/**
 * 基地（新版块）自动化测试
 *
 * 覆盖：
 * 1. 规格标定：基地 HP 3000 / DEF 300、一主两副 3 座炮塔（主 16 格 / 副 11 格，均可被击毁），
 *    四种武器对基地 / 炮塔的攻城分工与真实公式 evaluateHit / evaluateKill 一致；
 * 2. 选址：七张地图核心在出生停机坪后方 2.6 格、镜像公平、三座炮塔落在城墙塔楼上；
 * 3. 城墙体：大型瓮城可同时容纳 5 辆重坦（BASE_PARKING_SLOTS），全部为可破坏墙体类型，
 *    带 ownerSide 特殊阵营标记——不挡己方（坦克 / 炮弹 / 视线）、只挡敌方；双门洞可通行；
 * 4. 炮塔行为：主 16 格 / 副 11 格射界、墙体视线、回转锁定、弹链换弹、无提前量、可被击毁；
 * 5. 规则：基地为出生 / 复活点、被打爆判负、基地停用兜底；
 * 6. 模块边界：src/base 纯逻辑，不依赖整合版 / 界面 / 渲染 / 音频。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BASE_ASSAULT_PHASE_TIME,
  BASE_MODE_HP,
  BASE_OVERLOAD_MELT_RATE,
  BASE_OVERLOAD_MELT_RATE_LEAD,
  BASE_OVERLOAD_MELT_RATE_TRAIL,
  BASE_PARKING_SLOTS,
  BASE_SECONDARY_TURRET_SPEC,
  BASE_SECONDARY_TURRET_WEAPON,
  BASE_SIDES,
  BASE_SITE_DESIGN,
  BASE_SPEC,
  BASE_TURRET_LAYOUT,
  BASE_TURRET_SPEC,
  BASE_TURRET_WEAPON,
  BASE_WALL_GEOMETRY,
  BASE_WALL_PLANS,
  BaseBattle,
  baseInAssaultPhase,
  baseKillEvaluation,
  baseLocalToWorld,
  baseOverloadMeltPerSec,
  baseOverloadMeltRatesFor,
  baseSiegeRange,
  baseSiteDesignOf,
  baseSpecForMode,
  baseTurretCycleSeconds,
  baseTurretFullPenDps,
  baseTurretKillEvaluation,
  baseWallPlanOf,
  buildBaseWalls,
  createBaseRuntime,
  evaluateBaseTurretHit,
  evaluateWeaponAgainstBase,
  hasBaseTurretLineOfSight,
  isWithinBaseDefenseRange,
  otherBaseSide,
  resolveBasePlacements,
  resolveHullAgainstBaseCore,
  segmentBaseCoreT,
  validateBasePlacements,
  validateBaseWalls,
  withBaseWalls,
  type BasePlacements,
  type BaseTurretShot,
  type BaseTurretTarget,
} from '../src/base';
import { HIT_RADIUS, HULL_RADIUS, RESPAWN_DELAY } from '../src/game/sim';
import { MAP_CATALOG, buildMapByBiome } from '../src/maps';
import {
  BORDER_THICKNESS,
  DEFAULT_CLEARANCE_RADIUS,
  createEmptyMap,
  dist,
  isPassableAt,
  raycastBulletWallDistance,
  wallSignedDistance,
  type MapState,
} from '../src/mapModel';
import { BIOME_IDS, WALL_BRICK, WALL_ICE, WALL_STEEL, getWallSpec, type BiomeId } from '../src/mapTerrain';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { evaluateHit, evaluateKill } from '../src/weapons/formulas';

const rootDir = process.cwd();
const DT = 1 / 60;
const ZERO_SPREAD_RNG = (): number => 0.5;

function near(actual: number, expected: number, eps: number, message?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${message ?? '数值偏差过大'}：实际 ${actual}，期望 ${expected} ± ${eps}`);
}

/** 空旷自定义图（无既有墙体 / 地形），用于隔离验证炮塔射界、锁定与无提前量行为 */
function openTestMap(): MapState {
  const map = createEmptyMap(180, 140, 'plains');
  map.player = { x: 40, y: 70 };
  map.enemy = { x: 140, y: 70 };
  return map;
}

describe('1. 基地规格、多炮塔标定与耐久', () => {
  it('统一规格：HP 3000 / DEF 300 / 核心 1.5 / 平台 2.4 / 停机坪间距 2.6 / 复活延迟与整合版一致', () => {
    assert.equal(BASE_SPEC.maxHp, 3000);
    assert.equal(BASE_SPEC.defense, 300);
    assert.equal(BASE_SPEC.coreRadius, 1.5);
    assert.equal(BASE_SPEC.footprintRadius, 2.4);
    assert.equal(BASE_SPEC.spawnApronDistance, 2.6);
    assert.equal(BASE_SPEC.respawnDelay, RESPAWN_DELAY);
    assert.equal(BASE_SPEC.respawnDelay, 4);
    const apronClearance = BASE_SPEC.spawnApronDistance - BASE_SPEC.coreRadius;
    assert.ok(apronClearance > DEFAULT_CLEARANCE_RADIUS && apronClearance > HULL_RADIUS);
    assert.deepEqual([...BASE_SIDES], ['player', 'enemy']);
    assert.equal(otherBaseSide('player'), 'enemy');
    assert.equal(otherBaseSide('enemy'), 'player');
  });

  it('四种武器对基地的攻城分工：机枪 0 伤害、轻炮几乎无效、标准炮远程压制、重炮主攻城', () => {
    const mg = WEAPON_CATALOG['machine-gun'];
    const light = WEAPON_CATALOG['light-cannon'];
    const standard = WEAPON_CATALOG['standard-cannon'];
    const heavy = WEAPON_CATALOG['heavy-cannon'];

    const mgHit = evaluateWeaponAgainstBase(mg, 0);
    assert.equal(mgHit.blocked, true);
    assert.equal(mgHit.damage, 0);
    assert.equal(baseSiegeRange(mg), null);
    assert.equal(baseKillEvaluation(mg, 0).shots, Number.POSITIVE_INFINITY);

    const lightHit = evaluateWeaponAgainstBase(light, 0);
    assert.equal(lightHit.penetrationLevel, 'partial');
    near(lightHit.damage, 21.1111, 0.01);
    const lightRange = baseSiegeRange(light);
    assert.ok(lightRange !== null && lightRange > 17.9 && lightRange < 18.1);
    assert.equal(baseKillEvaluation(light, 0).shots, 143);

    const stdHit = evaluateWeaponAgainstBase(standard, 0);
    assert.equal(stdHit.penetrationLevel, 'partial');
    near(stdHit.damage, 156.4444, 0.01);
    const stdRange = baseSiegeRange(standard);
    assert.ok(stdRange !== null && stdRange > 26.5 && stdRange < 27.5);
    const stdKill = baseKillEvaluation(standard, 10);
    assert.equal(stdKill.shots, 20);
    // 单发装填炮的稳态击杀时间 = (发数 - 1) × 当前武器装填时间；跟随 catalog 的 2.2s 新口径，
    // 不再硬编码旧版 1.9s 对应的 36.1s。
    near(stdKill.timeToKill, (stdKill.shots - 1) * standard.reloadTime, 0.01);
    near(evaluateWeaponAgainstBase(standard, 22).damage, 78.9, 0.1);

    const heavyHit = evaluateWeaponAgainstBase(heavy, 0);
    assert.equal(heavyHit.penetrationLevel, 'full');
    assert.equal(heavyHit.damage, 520);
    const heavyRange = baseSiegeRange(heavy);
    assert.ok(heavyRange !== null && heavyRange > 24.5 && heavyRange < 25);
    const heavyKill = baseKillEvaluation(heavy, 10);
    assert.equal(heavyKill.shots, 6);
    near(heavyKill.timeToKill, (heavyKill.shots - 1) * heavy.reloadTime, 0.01);
    near(evaluateWeaponAgainstBase(heavy, 13).damage, 520, 1e-6);
    const heavyAt18 = evaluateWeaponAgainstBase(heavy, 18).damage;
    assert.ok(heavyAt18 > 300 && heavyAt18 < 520);
  });

  it('主炮塔 = 固定式标准炮塔：2.4s 单发、100 满穿 DPS、16 格射界、HP 1200 / DEF 300 / 命中半径 1.05', () => {
    assert.equal(BASE_TURRET_WEAPON.id, 'standard-cannon');
    assert.equal(BASE_TURRET_WEAPON.damage, 240);
    assert.equal(BASE_TURRET_WEAPON.penetration, 178);
    assert.equal(BASE_TURRET_WEAPON.muzzleVelocity, 34);
    assert.equal(BASE_TURRET_WEAPON.effectiveRange, 19);
    assert.equal(BASE_TURRET_WEAPON.reloadTime, 2.4);
    assert.equal(BASE_TURRET_WEAPON.magazineSize, 1);
    assert.equal(BASE_TURRET_WEAPON.spreadDeg, 0.5);
    assert.equal(BASE_TURRET_SPEC.engagementRange, 16);
    assert.equal(BASE_TURRET_SPEC.traverseSpeedDegPerSec, 55);
    assert.equal(BASE_TURRET_SPEC.acquireTime, 0.6);
    assert.equal(BASE_TURRET_SPEC.fireToleranceDeg, 2);
    assert.equal(BASE_TURRET_SPEC.muzzleOffset, 1.6);
    assert.equal(BASE_TURRET_SPEC.maxHp, 1200);
    assert.equal(BASE_TURRET_SPEC.defense, 300);
    assert.equal(BASE_TURRET_SPEC.hitRadius, 1.05);
    near(baseTurretCycleSeconds(), 2.4, 1e-9);
    near(baseTurretFullPenDps(), 100, 1e-9);

    const std = WEAPON_CATALOG['standard-cannon'];
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const light = WEAPON_CATALOG['light-cannon'];
    const mg = WEAPON_CATALOG['machine-gun'];
    assert.ok(std.effectiveRange > BASE_TURRET_SPEC.engagementRange);
    assert.ok(heavy.effectiveRange < BASE_TURRET_SPEC.engagementRange);
    assert.ok(light.effectiveRange < BASE_TURRET_SPEC.engagementRange);
    assert.ok(mg.effectiveRange < BASE_TURRET_SPEC.engagementRange);
    near(evaluateWeaponAgainstBase(std, 18).damage, 156.4444, 0.01);
    assert.ok(evaluateWeaponAgainstBase(heavy, 18).damage < 520);
  });

  it('副炮塔 ×2 = 固定式速射机枪：40 发弹链、11 格近防、HP 500 / DEF 180 / 命中半径 0.70', () => {
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.id, 'machine-gun');
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.damage, 20);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.penetration, 105);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.muzzleVelocity, 30);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.magazineSize, 40);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.fireInterval, 0.1);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.reloadTime, 2.2);
    assert.equal(BASE_SECONDARY_TURRET_WEAPON.spreadDeg, 1.5);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.engagementRange, 11);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.traverseSpeedDegPerSec, 120);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.acquireTime, 0.35);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.muzzleOffset, 1.0);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.maxHp, 500);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.defense, 180);
    assert.equal(BASE_SECONDARY_TURRET_SPEC.hitRadius, 0.7);
    near(baseTurretCycleSeconds(BASE_SECONDARY_TURRET_SPEC), 6.1, 1e-9);

    // 布局：主炮塔在门楼塔顶 (gateU, 0)，两座副炮塔在前角角楼顶 (frontCornerU, ±halfWidth)
    assert.equal(BASE_TURRET_LAYOUT.length, 3);
    assert.deepEqual(BASE_TURRET_LAYOUT.map((m) => m.index), [0, 1, 2]);
    assert.deepEqual(BASE_TURRET_LAYOUT.map((m) => m.role), ['main', 'secondary', 'secondary']);
    assert.equal(BASE_TURRET_LAYOUT[0]!.localX, BASE_WALL_GEOMETRY.gateU);
    assert.equal(BASE_TURRET_LAYOUT[0]!.localY, 0);
    assert.equal(BASE_TURRET_LAYOUT[1]!.localX, BASE_WALL_GEOMETRY.frontCornerU);
    assert.equal(BASE_TURRET_LAYOUT[1]!.localY, -BASE_WALL_GEOMETRY.halfWidth);
    assert.equal(BASE_TURRET_LAYOUT[2]!.localY, BASE_WALL_GEOMETRY.halfWidth);
    assert.ok(BASE_TURRET_LAYOUT[1]!.artScale < 1 && BASE_TURRET_LAYOUT[1]!.artScale > 0.4);

    // 副炮塔满穿爆发 DPS：装甲车 200 / 轻坦约 190.7 / 中坦约 109.7 / 重坦约 43.4；11 格衰减后对重坦仅剩轻微擦伤
    const expected: Array<[number, number]> = [
      [72, 200],
      [108, (20 * ((105 / 108 - 0.4) / 0.6)) / 0.1],
      [144, (20 * ((105 / 144 - 0.4) / 0.6)) / 0.1],
      [198, (20 * ((105 / 198 - 0.4) / 0.6)) / 0.1],
    ];
    for (const [def, dps] of expected) {
      near(evaluateBaseTurretHit(def, 8, BASE_SECONDARY_TURRET_SPEC).damage / 0.1, dps, 0.01);
    }
    const at11 = evaluateBaseTurretHit(198, 11, BASE_SECONDARY_TURRET_SPEC);
    assert.ok(at11.damage > 0 && at11.damage < 1, '11 格衰减后对重坦仅剩轻微擦伤');
  });

  it('主炮塔对默认底盘击毁发数与时间：装甲车 4、轻/中坦 5、重坦 8；堆甲重坦显著减伤', () => {
    const fullCases = [
      { def: 72, hp: 800, shots: 4, ttk: 7.2 },
      { def: 108, hp: 1000, shots: 5, ttk: 9.6 },
      { def: 144, hp: 1200, shots: 5, ttk: 9.6 },
    ];
    for (const c of fullCases) {
      const hit = evaluateBaseTurretHit(c.def, 10);
      assert.equal(hit.penetrationLevel, 'full');
      assert.equal(hit.damage, 240);
      assert.equal(baseTurretKillEvaluation(c.def, c.hp, 10).shots, c.shots);
      near(baseTurretKillEvaluation(c.def, c.hp, 10).timeToKill, c.ttk, 0.01);
    }
    // 重坦 DEF198：标准炮穿深 178 只能部分穿透，单发 199.6，需 8 发（约 16.8s）
    const heavyHit = evaluateBaseTurretHit(198, 10);
    assert.equal(heavyHit.penetrationLevel, 'partial');
    near(heavyHit.damage, 199.6, 0.1);
    assert.equal(baseTurretKillEvaluation(198, 1500, 10).shots, 8);
    near(baseTurretKillEvaluation(198, 1500, 10).timeToKill, 16.8, 0.01);
    const armored = evaluateBaseTurretHit(360, 10);
    assert.equal(armored.penetrationLevel, 'partial');
    near(armored.damage, 37.8, 0.1);
    assert.equal(baseTurretKillEvaluation(360, 1500, 10).shots, 40);
  });

  it('炮塔可被击毁：主炮塔重炮 3 发 / 标准炮 16 发，副炮塔重炮 1 发 / 标准炮 3 发，机枪对炮塔无效', () => {
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const std = WEAPON_CATALOG['standard-cannon'];
    const mg = WEAPON_CATALOG['machine-gun'];
    const mainKillHeavy = evaluateKill(heavy, BASE_TURRET_SPEC.defense, { distance: 10, targetHp: BASE_TURRET_SPEC.maxHp });
    const mainKillStd = evaluateKill(std, BASE_TURRET_SPEC.defense, { distance: 10, targetHp: BASE_TURRET_SPEC.maxHp });
    assert.equal(mainKillHeavy.shots, 3);
    assert.equal(mainKillStd.shots, 16);
    assert.equal(evaluateHit(mg, BASE_TURRET_SPEC.defense, { distance: 10 }).damage, 0);

    const subKillHeavy = evaluateKill(heavy, BASE_SECONDARY_TURRET_SPEC.defense, { distance: 10, targetHp: BASE_SECONDARY_TURRET_SPEC.maxHp });
    const subKillStd = evaluateKill(std, BASE_SECONDARY_TURRET_SPEC.defense, { distance: 10, targetHp: BASE_SECONDARY_TURRET_SPEC.maxHp });
    assert.equal(subKillHeavy.shots, 1);
    assert.equal(subKillStd.shots, 3);
  });
});

describe('2. 基地选址与大型瓮城：七张地图', () => {
  for (const meta of MAP_CATALOG) {
    describe(`${meta.name} · ${meta.subtitle}（${meta.biome}）`, () => {
      const map = buildMapByBiome(meta.biome);
      const placements = resolveBasePlacements(map);
      const walls = buildBaseWalls(placements);
      const eff = withBaseWalls(map, placements);

      it('基地核心 = 停机坪后退 2.6 格；三座炮塔落在城墙塔楼上并瞄准敌方；左右严格镜像', () => {
        assert.ok(map.player && map.enemy);
        const p = placements.player;
        const e = placements.enemy;
        assert.deepEqual(p.spawn, { x: map.player.x, y: map.player.y });
        assert.deepEqual(e.spawn, { x: map.enemy.x, y: map.enemy.y });
        near(p.center.x, p.spawn.x - 2.6, 1e-9);
        near(p.center.y, p.spawn.y, 1e-9);
        near(e.center.x, e.spawn.x + 2.6, 1e-9);
        near(e.center.y, e.spawn.y, 1e-9);

        assert.equal(p.turrets.length, 3);
        assert.equal(e.turrets.length, 3);
        for (const [idx, mount] of BASE_TURRET_LAYOUT.entries()) {
          const pt = p.turrets[idx]!;
          near(pt.position.x, p.center.x + mount.localX, 1e-9, `炮塔 ${idx} 应落在城墙塔楼局部偏移处`);
          near(pt.position.y, p.center.y + mount.localY, 1e-9);
          const et = e.turrets[idx]!;
          near(et.position.x, map.width - pt.position.x, 1e-9);
          near(et.position.y, pt.position.y, 1e-9);
          const aimLen = Math.hypot(e.center.x - pt.position.x, e.center.y - pt.position.y);
          near(
            (Math.cos(pt.initialAngle) * (e.center.x - pt.position.x) + Math.sin(pt.initialAngle) * (e.center.y - pt.position.y)) / aimLen,
            1,
            1e-9,
          );
          const eAimLen = Math.hypot(p.center.x - et.position.x, p.center.y - et.position.y);
          near(
            (Math.cos(et.initialAngle) * (p.center.x - et.position.x) + Math.sin(et.initialAngle) * (p.center.y - et.position.y)) / eAimLen,
            1,
            1e-9,
          );
        }
        near(e.center.x, map.width - p.center.x, 0.05);
        near(e.spawn.x, map.width - p.spawn.x, 0.05);
      });

      it('选址与城墙体校验全部通过：不压既有墙 / 致命地形，平台与城墙完整在边界内', () => {
        assert.deepEqual(validateBasePlacements(map, placements), []);
        assert.deepEqual(validateBaseWalls(map, placements), []);
        const p = placements.player;
        let nearestRaw = Number.POSITIVE_INFINITY;
        for (const w of map.walls) nearestRaw = Math.min(nearestRaw, wallSignedDistance(w, p.center.x, p.center.y));
        assert.ok(nearestRaw >= BASE_SPEC.footprintRadius + 2, `${meta.biome} 基地距既有工事仅 ${nearestRaw.toFixed(2)} 格`);
        for (const side of BASE_SIDES) {
          const b = placements[side];
          assert.ok(isPassableAt(map, b.spawn.x, b.spawn.y, DEFAULT_CLEARANCE_RADIUS, side));
          const apron = dist(b.spawn.x, b.spawn.y, b.center.x, b.center.y) - BASE_SPEC.coreRadius;
          assert.ok(apron >= DEFAULT_CLEARANCE_RADIUS);
        }
        // 城墙体与既有墙体净空充足
        let minGap = Number.POSITIVE_INFINITY;
        for (const w of walls) {
          const cx = w.shape === 'capsule' ? (w.x1 + w.x2) / 2 : w.shape === 'circle' ? w.x : w.x + w.w / 2;
          const cy = w.shape === 'capsule' ? (w.y1 + w.y2) / 2 : w.shape === 'circle' ? w.y : w.y + w.h / 2;
          for (const raw of map.walls) minGap = Math.min(minGap, wallSignedDistance(raw, cx, cy));
        }
        assert.ok(minGap > 2.5, `${meta.biome} 基地城墙与既有墙体最小净空仅 ${minGap.toFixed(2)} 格`);
      });

      it('城内可同时放入 5 辆己方重坦：5 个停车位净空达标、互不重叠、全部位于城墙与核心之外', () => {
        const p = placements.player;
        assert.equal(BASE_PARKING_SLOTS.length, 5);
        const pts = BASE_PARKING_SLOTS.map((s) => baseLocalToWorld(p, s.u, s.v));
        for (let i = 0; i < pts.length; i += 1) {
          const pt = pts[i]!;
          // 车位中心有 0.85 净空（按敌方墙体口径也成立），重坦车体四角（约 3.2×2.4 格）不碰墙、不碰核心
          assert.ok(
            isPassableAt(eff, pt.x, pt.y, DEFAULT_CLEARANCE_RADIUS, 'enemy'),
            `${meta.biome} 车位 ${i} 中心净空不足`,
          );
          for (const [du, dv] of [
            [-1.6, -1.2],
            [-1.6, 1.2],
            [1.6, -1.2],
            [1.6, 1.2],
          ] as const) {
            const q = { x: pt.x + du, y: pt.y + dv };
            assert.ok(
              isPassableAt(eff, q.x, q.y, 0.2, 'enemy'),
              `${meta.biome} 车位 ${i} 车体角点 (${du},${dv}) 压墙`,
            );
            assert.ok(
              dist(q.x, q.y, p.center.x, p.center.y) > BASE_SPEC.coreRadius + 0.2,
              `${meta.biome} 车位 ${i} 车体角点压住基地核心`,
            );
          }
          for (let j = i + 1; j < pts.length; j += 1) {
            assert.ok(dist(pt.x, pt.y, pts[j]!.x, pts[j]!.y) >= 3.15, '车位间距应满足重坦并排停放');
          }
        }
        // 己方坦克在城内任意车位均不被自家城墙阻挡
        assert.ok(isPassableAt(eff, pts[0]!.x, pts[0]!.y, DEFAULT_CLEARANCE_RADIUS, 'player'));
      });

      it('瓮城城墙全部为可破坏墙体 + ownerSide 标记；敌方被挡、只能走两侧门洞；己方穿墙放行', () => {
        const perSide = 17; // 4 后墙 + 3×2 侧墙 + 2 斜墙 + 5 塔楼
        assert.equal(walls.length, perSide * 2);
        assert.equal(new Set(walls.map((w) => w.id)).size, walls.length);
        const plan = baseWallPlanOf(meta.biome);
        for (const w of walls) {
          assert.equal(w.wallId, plan.wallId);
          assert.equal(getWallSpec(w.wallId)!.destructible, true, '基地墙体必须可破坏');
          assert.equal(w.ownerSide, w.id.startsWith('base-wall-player-') ? 'player' : 'enemy');
        }
        assert.equal(eff.walls.length, map.walls.length + walls.length);

        for (const side of BASE_SIDES) {
          const p = placements[side];
          const enemySide = otherBaseSide(side);
          const main = p.turrets[0]!.position;

          // 两侧门洞（v=±3.7）中心线可通行，门楼正中 (8.0, 0) 被门楼塔挡住
          for (const v of [-3.7, 3.7]) {
            for (const u of [7.0, 8.0, 9.0, 10.0]) {
              const pt = baseLocalToWorld(p, u, v);
              assert.ok(
                isPassableAt(eff, pt.x, pt.y, DEFAULT_CLEARANCE_RADIUS, enemySide),
                `${meta.biome} ${side} 侧门 (${u},${v}) 敌方不可通行`,
              );
            }
          }
          const towerPoint = baseLocalToWorld(p, BASE_WALL_GEOMETRY.gateU, 0);
          assert.equal(isPassableAt(eff, towerPoint.x, towerPoint.y, DEFAULT_CLEARANCE_RADIUS, enemySide), false);
          assert.equal(isPassableAt(eff, towerPoint.x, towerPoint.y, DEFAULT_CLEARANCE_RADIUS, side), true, '己方放行门楼塔');

          // 侧翼：敌方炮弹 / 视线被城墙挡断；己方放行
          const flank = baseLocalToWorld(p, 0, 11);
          assert.notEqual(raycastBulletWallDistance(eff, flank.x, flank.y, p.center.x, p.center.y, enemySide), null);
          assert.equal(hasBaseTurretLineOfSight(main, eff, flank.x, flank.y, enemySide), false);
          assert.equal(raycastBulletWallDistance(eff, flank.x, flank.y, p.center.x, p.center.y, side), null);
          assert.equal(hasBaseTurretLineOfSight(main, eff, flank.x, flank.y, side), true);

          // 侧门正对核心方向：敌方炮弹可经侧门直射核心（(10.5, 3.7) → 核心）
          const lane = baseLocalToWorld(p, 10.5, 3.7);
          assert.equal(raycastBulletWallDistance(eff, lane.x, lane.y, p.center.x, p.center.y, enemySide), null);
          // 门楼正中方向被门楼塔挡断
          const centerLine = baseLocalToWorld(p, 12, 0);
          assert.notEqual(raycastBulletWallDistance(eff, centerLine.x, centerLine.y, p.center.x, p.center.y, enemySide), null);

          // 侧墙实体中点：己方坦克可穿行，敌方被挡
          const onSideWall = baseLocalToWorld(p, 0, BASE_WALL_GEOMETRY.halfWidth);
          assert.equal(isPassableAt(eff, onSideWall.x, onSideWall.y, DEFAULT_CLEARANCE_RADIUS, side), true);
          assert.equal(isPassableAt(eff, onSideWall.x, onSideWall.y, DEFAULT_CLEARANCE_RADIUS, enemySide), false);
        }
      });
    });
  }

  it('七张地图均拥有基地选址说明与可破坏城墙方案', () => {
    assert.deepEqual(Object.keys(BASE_SITE_DESIGN).sort(), [...BIOME_IDS].sort());
    assert.deepEqual(Object.keys(BASE_WALL_PLANS).sort(), [...BIOME_IDS].sort());
    const expected: Record<BiomeId, number> = {
      desert: WALL_BRICK,
      plains: WALL_BRICK,
      snow: WALL_ICE,
      volcano: WALL_STEEL,
      city: WALL_BRICK,
      neon: WALL_STEEL,
      future: WALL_STEEL,
    };
    for (const biome of BIOME_IDS as readonly BiomeId[]) {
      const design = baseSiteDesignOf(biome);
      assert.equal(design.biome, biome);
      assert.ok(design.siteName.length >= 4 && design.note.length >= 30);
      const plan = baseWallPlanOf(biome);
      assert.equal(plan.wallId, expected[biome]);
      assert.equal(getWallSpec(plan.wallId)!.destructible, true);
      assert.ok(plan.note.length >= 15);
    }
  });

  it('自定义地图出生点贴边时基地系统自动停用：不追加墙体、不索敌、不阻挡', () => {
    const map = createEmptyMap(128, 84, 'plains');
    map.player = { x: 2.6, y: 2.6 };
    map.enemy = { x: 10.6, y: 2.6 };
    const battle = new BaseBattle({ map });
    assert.equal(battle.active, false);
    assert.equal(battle.map, map);
    assert.equal(battle.canRespawn('player'), true);
    const target: BaseTurretTarget = { id: 'enemy-tank', side: 'enemy', x: 10.6, y: 2.6, alive: true };
    for (let i = 0; i < 120; i += 1) assert.deepEqual(battle.step(DT, [target], ZERO_SPREAD_RNG), []);
    assert.equal(battle.resolveShellHit('enemy', 20, 2.6, 5, 2.6), null);
    assert.equal(battle.resolveTurretHit('enemy', 20, 2.6, 5, 2.6), null);
    assert.equal(battle.applyDamage('player', 500).damageTaken, 0);
    assert.equal(battle.applyTurretHit('player', 0, WEAPON_CATALOG['heavy-cannon'], 5).damageTaken, 0);
  });
});

describe('3. 基地防御炮塔行为（一主两副）', () => {
  it('主炮塔射界内 12 格通视：0.6s 锁定后每 2.4s 一发；两座副炮塔因 11 格射界不参与', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const main = battle.placements.player.turrets[0]!.position;
    const target: BaseTurretTarget = { id: 'enemy-tank', side: 'enemy', x: main.x + 12, y: main.y, alive: true };
    const shots: BaseTurretShot[] = [];
    const times: number[] = [];
    let time = 0;
    for (let i = 0; i < Math.round(60 * 6.5); i += 1) {
      const out = battle.step(DT, [target], ZERO_SPREAD_RNG);
      time += DT;
      for (const s of out) {
        shots.push(s);
        times.push(time);
      }
    }
    assert.equal(shots.length, 3);
    assert.ok(shots.every((s) => s.turretIndex === 0 && s.ownerSide === 'player'));
    near(times[0]!, 0.6, 0.04);
    near(times[1]! - times[0]!, 2.4, 0.03);
    near(times[2]! - times[1]!, 2.4, 0.03);
    const first = shots[0]!;
    assert.equal(first.weaponId, 'standard-cannon');
    near(first.x, main.x + BASE_TURRET_SPEC.muzzleOffset, 1e-6);
    near(first.y, main.y, 1e-6);
    near(first.vx, 34, 1e-6);
    near(first.vy, 0, 1e-6);
    assert.equal(first.traveled, 0);
    near(first.maxDistance, 34 * 3.5, 1e-6);
    assert.equal(battle.bases.player.turrets[0]!.shotsFired, 3);
    assert.equal(battle.bases.player.turrets[0]!.targetId, 'enemy-tank');
    assert.equal(battle.bases.player.turrets[1]!.shotsFired, 0);
    assert.equal(battle.bases.player.turrets[2]!.shotsFired, 0);
    assert.equal(battle.bases.enemy.turrets[0]!.shotsFired, 0);
  });

  it('目标贴近城内 10 格：两座副炮塔先于主炮塔开火（0.1s 连射、40 发后 2.2s 换弹），主炮塔 0.6s 开火', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const center = battle.placements.player.center;
    const target: BaseTurretTarget = { id: 'enemy-tank', side: 'enemy', x: center.x + 10, y: center.y, alive: true };
    const shots: BaseTurretShot[] = [];
    const times: number[] = [];
    let time = 0;
    for (let i = 0; i < 60 * 9; i += 1) {
      const out = battle.step(DT, [target], ZERO_SPREAD_RNG);
      time += DT;
      for (const s of out) {
        shots.push(s);
        times.push(time);
      }
    }
    const mainShots = shots.filter((s) => s.turretIndex === 0);
    const upper = shots.filter((s) => s.turretIndex === 1);
    const lower = shots.filter((s) => s.turretIndex === 2);
    const mainTime = times[shots.indexOf(mainShots[0]!)];
    assert.equal(mainShots.length, 4);
    near(mainTime, 0.6, 0.05);
    assert.equal(upper.length, lower.length);
    assert.ok(upper.length >= 60);
    const upperTimes = times.filter((_, i) => shots[i]!.turretIndex === 1);
    // 副炮塔从朝敌方基地的初始角转向城内目标约 57°（120°/s ≈ 0.48s），先于主炮塔 0.6s 开火
    assert.ok(upperTimes[0]! < mainTime, `副炮塔应早于主炮塔开火（副 ${upperTimes[0]!.toFixed(2)}s / 主 ${mainTime.toFixed(2)}s）`);
    near(upperTimes[0]!, 0.47, 0.08);
    near(upperTimes[1]! - upperTimes[0]!, 0.1, 0.025);
    near(upperTimes[39]! - upperTimes[0]!, 3.9, 0.06);
    near(upperTimes[40]! - upperTimes[39]!, 2.2, 0.08);
    const sideShot = upper[0]!;
    assert.equal(sideShot.weaponId, 'machine-gun');
    assert.equal(sideShot.weapon, BASE_SECONDARY_TURRET_WEAPON);
    near(Math.hypot(sideShot.vx, sideShot.vy), 30, 1e-6);
    // 打空弹链进入换弹状态，之后自动补满 40 发
    const state = battle.bases.player.turrets[1]!;
    assert.ok(state.maxHp === 500 && state.hp === 500 && state.alive === true);
  });

  it('16 格 / 11 格射界边界：边界内可锁定开火，越界不索敌', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const main = battle.placements.player.turrets[0]!.position;
    const outOfRange: BaseTurretTarget = { id: 'enemy-out', side: 'enemy', x: main.x + 16.01, y: main.y, alive: true };
    assert.equal(isWithinBaseDefenseRange(main, BASE_TURRET_SPEC, outOfRange.x, outOfRange.y), false);
    for (let i = 0; i < 120; i += 1) assert.deepEqual(battle.step(DT, [outOfRange], ZERO_SPREAD_RNG), []);
    const edge: BaseTurretTarget = { id: 'enemy-edge', side: 'enemy', x: main.x + 16, y: main.y, alive: true };
    assert.equal(isWithinBaseDefenseRange(main, BASE_TURRET_SPEC, edge.x, edge.y), true);
    let fired = false;
    for (let i = 0; i < 60 && !fired; i += 1) fired = battle.step(DT, [edge], ZERO_SPREAD_RNG).some((s) => s.turretIndex === 0);
    assert.equal(fired, true);
    const sideTurret = battle.placements.player.turrets[1]!.position;
    assert.equal(isWithinBaseDefenseRange(sideTurret, BASE_SECONDARY_TURRET_SPEC, sideTurret.x, sideTurret.y + 10.999), true);
    assert.equal(isWithinBaseDefenseRange(sideTurret, BASE_SECONDARY_TURRET_SPEC, sideTurret.x, sideTurret.y + 11.001), false);
  });

  it('特殊阵营城墙：己方炮塔隔自家城墙照常索敌开火；地图既有墙体（沙漠岩弧）仍挡断视线', () => {
    const plains = buildMapByBiome('plains');
    const battle = new BaseBattle({ map: plains });
    const center = battle.placements.player.center;
    const main = battle.placements.player.turrets[0]!.position;
    const sideTarget: BaseTurretTarget = { id: 'enemy-flank', side: 'enemy', x: center.x, y: center.y + 11, alive: true };
    assert.equal(hasBaseTurretLineOfSight(main, battle.map, sideTarget.x, sideTarget.y, 'player'), true);
    assert.equal(hasBaseTurretLineOfSight(main, battle.map, sideTarget.x, sideTarget.y, 'enemy'), false, '敌方视角应被玩家基地城墙遮挡');
    const turrets = new Set<number>();
    for (let i = 0; i < Math.round(60 * 3.6); i += 1) {
      for (const s of battle.step(DT, [sideTarget], ZERO_SPREAD_RNG)) turrets.add(s.turretIndex);
    }
    assert.equal(turrets.has(0), true, '主炮塔应隔着自家城墙锁定侧翼目标');
    assert.equal(turrets.has(2), true, '近侧副炮塔也应开火');

    const desert = buildMapByBiome('desert');
    const desertBattle = new BaseBattle({ map: desert });
    const dc = desertBattle.placements.player.center;
    const dm = desertBattle.placements.player.turrets[0]!.position;
    const behindRock: BaseTurretTarget = { id: 'enemy-hidden', side: 'enemy', x: dc.x + 13.5, y: dc.y + 2, alive: true };
    assert.equal(hasBaseTurretLineOfSight(dm, desertBattle.map, behindRock.x, behindRock.y, 'player'), false, '沙漠岩弧应挡断主炮塔视线');
    for (let i = 0; i < 180; i += 1) assert.deepEqual(desertBattle.step(DT, [behindRock], ZERO_SPREAD_RNG), []);
    assert.equal(desertBattle.bases.player.turrets[0]!.targetId, null);
    const beforeRock: BaseTurretTarget = { id: 'enemy-open', side: 'enemy', x: dc.x + 10, y: dc.y, alive: true };
    assert.equal(hasBaseTurretLineOfSight(dm, desertBattle.map, beforeRock.x, beforeRock.y, 'player'), true);
    let fired = false;
    for (let i = 0; i < 60 && !fired; i += 1) fired = desertBattle.step(DT, [beforeRock], ZERO_SPREAD_RNG).length > 0;
    assert.equal(fired, true);
  });

  it('炮塔耐久：重炮 3 发摧毁主炮塔、1 发摧毁副炮塔；被毁炮塔停火且不再被炮弹命中', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const enemyBase = battle.bases.enemy;
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const std = WEAPON_CATALOG['standard-cannon'];
    assert.equal(enemyBase.turrets[0]!.maxHp, 1200);
    assert.equal(enemyBase.turrets[1]!.maxHp, 500);

    // 重炮打主炮塔：520 → 680 → 160 → 0
    const h1 = battle.applyTurretHit('enemy', 0, heavy, 10);
    assert.equal(h1.damageTaken, 520);
    assert.equal(h1.hpAfter, 680);
    assert.equal(h1.destroyedNow, false);
    const h2 = battle.applyTurretHit('enemy', 0, heavy, 10);
    assert.equal(h2.hpAfter, 160);
    assert.equal(h2.destroyedNow, false);
    const h3 = battle.applyTurretHit('enemy', 0, heavy, 10);
    assert.equal(h3.hpAfter, 0);
    assert.equal(h3.destroyedNow, true);
    assert.equal(enemyBase.turrets[0]!.alive, false);
    assert.equal(battle.applyTurretHit('enemy', 0, heavy, 10).damageTaken, 0, '已毁炮塔不再受伤');

    // 重炮 1 发拆副炮塔；标准炮对主炮塔需 16 发（用另一局验证）
    const hSub = battle.applyTurretHit('enemy', 1, heavy, 10);
    assert.equal(hSub.destroyedNow, true);
    assert.equal(enemyBase.turrets[1]!.alive, false);
    assert.equal(enemyBase.turrets[2]!.alive, true);

    // 被毁炮塔不再参与开火：把玩家放到敌方基地附近，仅存副炮塔 2 可开火
    const enemyPlacement = battle.placements.enemy;
    const target: BaseTurretTarget = { id: 'player', side: 'player', x: enemyPlacement.center.x - 9, y: enemyPlacement.center.y, alive: true };
    const firedBy = new Set<number>();
    for (let i = 0; i < 60; i += 1) {
      for (const s of battle.step(DT, [target], ZERO_SPREAD_RNG)) firedBy.add(s.turretIndex);
    }
    assert.equal(firedBy.has(0), false);
    assert.equal(firedBy.has(1), false);
    assert.equal(firedBy.has(2), true);

    // 命中判定：瞄准已毁主炮塔中心不再命中炮塔；瞄准存活副炮塔 2 可命中
    const mainPos = enemyPlacement.turrets[0]!.position;
    const sub2Pos = enemyPlacement.turrets[2]!.position;
    assert.equal(battle.resolveTurretHit('player', mainPos.x - 12, mainPos.y, mainPos.x + 12, mainPos.y), null);
    const hitSub = battle.resolveTurretHit('player', sub2Pos.x - 12, sub2Pos.y, sub2Pos.x + 12, sub2Pos.y);
    assert.ok(hitSub && hitSub.side === 'enemy' && hitSub.turretIndex === 2);
    // 副炮塔 DEF 180 / HP 500：标准炮 235.56 → 264.44 → 28.89 → 0，共 3 发
    near(battle.applyTurretHit('enemy', 2, std, 10).hpAfter, 264.44444444444446, 1e-9);
    near(battle.applyTurretHit('enemy', 2, std, 10).hpAfter, 28.888888888888914, 1e-9);
    assert.equal(battle.applyTurretHit('enemy', 2, std, 10).destroyedNow, true);
    assert.equal(enemyBase.turrets.every((t) => !t.alive), true);
    // 炮塔全毁不影响基地核心与胜负
    assert.equal(battle.bases.enemy.alive, true);
    assert.equal(battle.isOver, false);

    battle.reset();
    assert.equal(battle.bases.enemy.turrets.every((t) => t.alive && t.hp === t.maxHp), true);
  });

  it('回转上限：主炮塔 55°/s 追不上近距高速绕圈（仅偶发迎面一发），慢速目标按 2.4s 节拍稳定点名', () => {
    const map = openTestMap();
    const orbitRadius = 2.5;
    const fast = new BaseBattle({ map });
    const fastMain = fast.placements.player.turrets[0]!.position;
    const omegaFast = 5 / orbitRadius;
    const fastShots: number[] = [];
    for (let i = 0; i < Math.round(60 * 6.5); i += 1) {
      const t = i * DT;
      const a = omegaFast * t;
      const target: BaseTurretTarget = { id: 'fast-car', side: 'enemy', x: fastMain.x + Math.cos(a) * orbitRadius, y: fastMain.y + Math.sin(a) * orbitRadius, alive: true };
      if (fast.step(DT, [target], ZERO_SPREAD_RNG).some((s) => s.turretIndex === 0)) fastShots.push(t + DT);
    }
    assert.ok(fastShots.length <= 1);
    if (fastShots.length === 1) assert.ok(fastShots[0]! > 3);

    const slow = new BaseBattle({ map });
    const slowMain = slow.placements.player.turrets[0]!.position;
    const omegaSlow = 1.5 / orbitRadius;
    const slowShots: number[] = [];
    for (let i = 0; i < Math.round(60 * 6.5); i += 1) {
      const t = i * DT;
      const a = omegaSlow * t;
      const target: BaseTurretTarget = { id: 'slow-tank', side: 'enemy', x: slowMain.x + Math.cos(a) * orbitRadius, y: slowMain.y + Math.sin(a) * orbitRadius, alive: true };
      if (slow.step(DT, [target], ZERO_SPREAD_RNG).some((s) => s.turretIndex === 0)) slowShots.push(t + DT);
    }
    assert.equal(slowShots.length, 3);
    near(slowShots[0]!, 0.6, 0.04);
    near(slowShots[1]! - slowShots[0]!, 2.4, 0.04);
    near(slowShots[2]! - slowShots[1]!, 2.4, 0.04);
  });

  it('自动火控不计算提前量：对高速横穿目标会开火，但直线炮弹从目标身后掠过落空', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const main = battle.placements.player.turrets[0]!.position;
    const crossSpeed = 4;
    const targetX = main.x + 12;
    let targetY = main.y - 1.4;
    let shot: BaseTurretShot | null = null;
    let fireTime = 0;
    for (let i = 0; i < 120 && !shot; i += 1) {
      const target: BaseTurretTarget = { id: 'crossing', side: 'enemy', x: targetX, y: targetY, alive: true };
      const out = battle.step(DT, [target], ZERO_SPREAD_RNG).filter((s) => s.turretIndex === 0);
      if (out.length > 0) {
        shot = out[0]!;
        fireTime = (i + 1) * DT;
        break;
      }
      targetY += crossSpeed * DT;
    }
    assert.ok(shot);
    near(fireTime, 0.6, 0.06);
    const fireTarget = { x: targetX, y: targetY };
    let minDist = Number.POSITIVE_INFINITY;
    for (let tau = 0; tau <= 0.6; tau += 0.001) {
      minDist = Math.min(
        minDist,
        Math.hypot(shot.x + shot.vx * tau - fireTarget.x, shot.y + shot.vy * tau - (fireTarget.y + crossSpeed * tau)),
      );
    }
    assert.ok(minDist > HIT_RADIUS, `无提前量炮弹应从目标身后掠过（最近 ${minDist.toFixed(2)} 格）`);
  });

  it('只锁定敌方存活目标；基地被摧毁后全部炮塔立即停火', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const center = battle.placements.player.center;
    const sameSide: BaseTurretTarget = { id: 'own', side: 'player', x: center.x + 6, y: center.y, alive: true };
    const deadEnemy: BaseTurretTarget = { id: 'dead', side: 'enemy', x: center.x + 6, y: center.y, alive: false };
    for (let i = 0; i < 120; i += 1) assert.deepEqual(battle.step(DT, [sameSide, deadEnemy], ZERO_SPREAD_RNG), []);
    assert.equal(battle.bases.player.turrets.every((t) => t.targetId === null), true);
    const aliveEnemy: BaseTurretTarget = { id: 'alive', side: 'enemy', x: center.x + 10, y: center.y, alive: true };
    let fired = false;
    for (let i = 0; i < 60 && !fired; i += 1) fired = battle.step(DT, [aliveEnemy], ZERO_SPREAD_RNG).length > 0;
    assert.equal(fired, true);
    const before = battle.bases.player.turrets.map((t) => t.shotsFired);
    const destroyed = battle.applyDamage('player', 999999);
    assert.equal(destroyed.destroyedNow, true);
    assert.equal(battle.winner, 'enemy');
    for (let i = 0; i < 180; i += 1) assert.deepEqual(battle.step(DT, [aliveEnemy], ZERO_SPREAD_RNG), []);
    assert.deepEqual(battle.bases.player.turrets.map((t) => t.shotsFired), before);
    assert.equal(battle.resolveTurretHit('enemy', center.x - 20, center.y, center.x + 20, center.y), null);
  });
});

describe('4. 出生 / 复活、基地耐久与胜负', () => {
  it('出生 / 复活点 = 基地前方停机坪；基地存活且对局未结束才允许重生', () => {
    for (const meta of MAP_CATALOG) {
      const map = buildMapByBiome(meta.biome);
      const battle = new BaseBattle({ map });
      assert.equal(battle.active, true);
      const pSpawn = battle.getSpawn('player');
      const eSpawn = battle.getSpawn('enemy');
      assert.deepEqual({ x: pSpawn.x, y: pSpawn.y }, map.player);
      assert.deepEqual({ x: eSpawn.x, y: eSpawn.y }, map.enemy);
      assert.equal(battle.canRespawn('player'), true);
      assert.equal(battle.canRespawn('enemy'), true);
    }
  });

  it('基地被打爆立即判对方胜利：后续伤害与炮塔开火忽略，reset 恢复基地与炮塔耐久', () => {
    const battle = new BaseBattle({ map: buildMapByBiome('desert') });
    const chip = battle.applyDamage('player', 100);
    assert.equal(chip.hpAfter, 2900);
    assert.equal(chip.winner, null);
    const dead = battle.applyDamage('player', 999999);
    assert.equal(dead.destroyedNow, true);
    assert.equal(dead.winner, 'enemy');
    assert.equal(battle.isOver, true);
    assert.equal(battle.canRespawn('player'), false);
    assert.equal(battle.canRespawn('enemy'), false);
    const ignored = battle.applyWeaponHit('enemy', WEAPON_CATALOG['heavy-cannon'], 5);
    assert.equal(ignored.damageTaken, 0);
    assert.equal(ignored.winner, 'enemy');
    battle.reset();
    assert.equal(battle.isOver, false);
    assert.equal(battle.bases.player.hp, 3000);
    assert.equal(battle.bases.player.turrets.every((t) => t.alive && t.hp === t.maxHp && t.shotsFired === 0), true);
    assert.equal(battle.canRespawn('player'), true);
  });

  it('敌方基地被重炮打爆 → 玩家胜（6 发）；标准炮需 20 发；机枪 0 伤害', () => {
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const battle = new BaseBattle({ map: buildMapByBiome('plains') });
    let shots = 0;
    while (!battle.isOver && shots < 50) {
      battle.applyWeaponHit('enemy', heavy, 10);
      shots += 1;
    }
    assert.equal(shots, 6);
    assert.equal(battle.winner, 'player');
    assert.equal(battle.canRespawn('player'), false);

    const city = new BaseBattle({ map: buildMapByBiome('city') });
    const mgOut = city.applyWeaponHit('enemy', WEAPON_CATALOG['machine-gun'], 3);
    assert.equal(mgOut.damageTaken, 0);
    let stdShots = 0;
    while (!city.isOver && stdShots < 100) {
      city.applyWeaponHit('enemy', WEAPON_CATALOG['standard-cannon'], 10);
      stdShots += 1;
    }
    assert.equal(stdShots, 20);
    assert.equal(city.winner, 'player');
  });

  it('炮弹线段与基地核心求交；核心是实体障碍，坦克会被推出，出生停机坪在核心之外', () => {
    const battle = new BaseBattle({ map: openTestMap() });
    const p = battle.placements.player;
    const e = battle.placements.enemy;
    near(segmentBaseCoreT(p, 1.5, p.center.x - 10, p.center.y, p.center.x + 10, p.center.y)!, 0.425, 1e-9);
    const hit = battle.resolveShellHit('player', e.center.x - 20, e.center.y, e.center.x + 20, e.center.y);
    assert.ok(hit && hit.side === 'enemy');
    near(hit.t, (20 - 1.5) / 40, 1e-9);
    assert.equal(battle.resolveShellHit('enemy', e.center.x - 20, e.center.y, e.center.x + 20, e.center.y), null);
    assert.equal(battle.resolveHull(p.spawn.x, p.spawn.y, HULL_RADIUS).hit, false);
    const pushed = battle.resolveHull(p.center.x + 1.8, p.center.y, HULL_RADIUS);
    assert.equal(pushed.hit, true);
    near(pushed.x, p.center.x + 1.5 + HULL_RADIUS, 1e-9);
    const degenerate = resolveHullAgainstBaseCore(p, 1.5, p.center.x, p.center.y, HULL_RADIUS);
    assert.ok(degenerate.hit && degenerate.x > p.center.x);
    battle.applyDamage('player', 999999);
    assert.equal(battle.resolveHull(p.center.x + 1.8, p.center.y, HULL_RADIUS).hit, false);
    assert.equal(battle.resolveShellHit('enemy', p.center.x - 20, p.center.y, p.center.x + 20, p.center.y), null);
  });

  it('createBaseRuntime 按布局生成满耐久 / 满弹药炮塔', () => {
    const base = createBaseRuntime('player', BASE_SPEC, [0, 0.1, -0.1], [1, 40, 40], [1200, 500, 500]);
    assert.equal(base.hp, 3000);
    assert.equal(base.turrets.length, 3);
    assert.deepEqual(base.turrets.map((t) => t.maxHp), [1200, 500, 500]);
    assert.equal(base.turrets.every((t) => t.alive && t.hp === t.maxHp && t.destroyedAt === null), true);
    assert.deepEqual(base.turrets.map((t) => t.ammo), [1, 40, 40]);
    assert.equal(BASE_SPEC.respawnDelay, RESPAWN_DELAY);
  });
});

describe('4.1 总攻阶段（基地过载）与按模式缩放', () => {
  it('按模式缩放：1v1 3000 / 2v2 4200 / 3v3 4800，未知人数按 1v1 处理', () => {
    assert.equal(BASE_MODE_HP[1], 3000);
    assert.equal(BASE_MODE_HP[2], 4200);
    assert.equal(BASE_MODE_HP[3], 4800);
    assert.equal(baseSpecForMode(1), BASE_SPEC);
    assert.equal(baseSpecForMode(2).maxHp, 4200);
    assert.equal(baseSpecForMode(3).maxHp, 4800);
    assert.equal(baseSpecForMode(0).maxHp, 3000);
    assert.equal(baseSpecForMode(9).maxHp, 4800);
    assert.equal(baseSpecForMode(3).defense, BASE_SPEC.defense);
  });

  it('新版总攻时点：600s 才进入过载，599.9s 仍为常规阶段', () => {
    assert.equal(BASE_ASSAULT_PHASE_TIME, 600);
    assert.equal(baseInAssaultPhase(599.9), false);
    assert.equal(baseInAssaultPhase(600), true);
    assert.equal(baseInAssaultPhase(600.1), true);
    assert.equal(baseInAssaultPhase(100, 100), true);
  });

  it('总攻阶段：炮塔停机、重型火炮攻城伤害提升、双方基地同帧熔毁判平局', () => {
    const battle = new BaseBattle({ map: buildMapByBiome('plains'), assaultPhaseTime: 10 });
    assert.equal(BASE_ASSAULT_PHASE_TIME, 600);
    assert.equal(BASE_OVERLOAD_MELT_RATE, 0.0125);
    assert.equal(baseOverloadMeltPerSec(BASE_SPEC), 37.5);
    // 过载前：标准炮攻城 156.44/发
    const normal = evaluateWeaponAgainstBase(WEAPON_CATALOG['standard-cannon'], 0, BASE_SPEC, false);
    assert.ok(Math.abs(normal.damage - 156.44) < 0.05);
    // 推进到总攻阶段（无目标在射界内）
    const dt = 0.1;
    for (let i = 0; i < 110; i += 1) battle.step(dt, []);
    assert.equal(battle.inAssaultPhase, true);
    assert.equal(battle.isOver, false);
    // 过载中：防御炮塔停机（有目标也不开火），标准炮等效防御 225 → 112.5，伤害 240/发
    const target: BaseTurretTarget = {
      id: 'p',
      side: 'player',
      x: battle.placements.player.center.x + 6,
      y: battle.placements.player.center.y,
      alive: true,
    };
    const shots = battle.step(dt, [target]);
    assert.equal(shots.length, 0, '过载阶段炮塔应全部停机');
    const overloaded = evaluateWeaponAgainstBase(WEAPON_CATALOG['standard-cannon'], 0, BASE_SPEC, true);
    assert.equal(overloaded.damage, 240);
    // 过载熔毁：双方同步掉血；同帧双毁 → isOver = true、winner = null（平局）
    const hpBefore = battle.bases.player.hp;
    for (let i = 0; i < 10; i += 1) battle.step(0.1, []);
    assert.ok(Math.abs(battle.bases.player.hp - (hpBefore - 37.5)) < 1e-6);
    assert.ok(Math.abs(battle.bases.enemy.hp - battle.bases.player.hp) < 1e-6);
    for (let i = 0; i < 900 && !battle.isOver; i += 1) battle.step(0.1, []);
    assert.equal(battle.isOver, true);
    assert.equal(battle.winner, null, '双方基地同帧熔毁应判平局');
    assert.equal(battle.bases.player.alive, false);
    assert.equal(battle.bases.enemy.alive, false);
    assert.equal(battle.canRespawn('player'), false);
    battle.reset();
    assert.equal(battle.isOver, false);
    assert.equal(battle.bases.player.hp, 3000);
  });

  it('总攻阶段前已积累基地伤害的一方获胜：敌方基地先熔毁归零', () => {
    const battle = new BaseBattle({ map: buildMapByBiome('plains'), assaultPhaseTime: 1 });
    // 先削掉敌方 1500 HP（过载前），再进入总攻阶段：敌方基地应比己方早熔毁约 40s
    battle.applyDamage('enemy', 1500);
    for (let i = 0; i < 500 && !battle.isOver; i += 1) battle.step(0.1, []);
    assert.equal(battle.isOver, true);
    assert.equal(battle.winner, 'player');
    assert.equal(battle.bases.enemy.alive, false);
    assert.equal(battle.bases.player.alive, true);
  });

  it('熔毁按累计基地伤害差调速：领先方 1.0%/s、落后方 1.5%/s、对等 1.25%/s', () => {
    assert.equal(BASE_OVERLOAD_MELT_RATE, 0.0125);
    assert.equal(BASE_OVERLOAD_MELT_RATE_LEAD, 0.01);
    assert.equal(BASE_OVERLOAD_MELT_RATE_TRAIL, 0.015);
    assert.deepEqual(baseOverloadMeltRatesFor({ player: 0, enemy: 0 }), {
      player: BASE_OVERLOAD_MELT_RATE,
      enemy: BASE_OVERLOAD_MELT_RATE,
    });
    assert.deepEqual(baseOverloadMeltRatesFor({ player: 100, enemy: 300 }), {
      player: BASE_OVERLOAD_MELT_RATE_LEAD,
      enemy: BASE_OVERLOAD_MELT_RATE_TRAIL,
    });
    assert.deepEqual(baseOverloadMeltRatesFor({ player: 300, enemy: 100 }), {
      player: BASE_OVERLOAD_MELT_RATE_TRAIL,
      enemy: BASE_OVERLOAD_MELT_RATE_LEAD,
    });
    assert.equal(baseOverloadMeltPerSec(BASE_SPEC, BASE_OVERLOAD_MELT_RATE_LEAD), 30);
    assert.equal(baseOverloadMeltPerSec(BASE_SPEC, BASE_OVERLOAD_MELT_RATE_TRAIL), 45);
  });

  it('累计基地伤害领先方熔毁更慢：落后方基地先爆炸，领先方基地保持存活', () => {
    const battle = new BaseBattle({ map: buildMapByBiome('plains'), assaultPhaseTime: 1 });
    // 只削掉敌方基地 1 HP：玩家即成为累计基地伤害领先方（1.0%/s），敌方落后方（1.5%/s）先熔毁
    battle.applyDamage('enemy', 1);
    for (let i = 0; i < 2000 && !battle.isOver; i += 1) battle.step(0.1, []);
    assert.equal(battle.isOver, true);
    assert.equal(battle.winner, 'player', '累计对敌方基地伤害更多的一方应获胜');
    assert.equal(battle.bases.enemy.alive, false);
    assert.equal(battle.bases.player.alive, true, '领先方基地应因更慢熔毁而保持存活');
  });

  it('同帧双毁且累计伤害相同时，按剩余战力第二判定：战力高者胜、相同才平局', () => {
    const strengthWin = new BaseBattle({
      map: buildMapByBiome('plains'),
      assaultPhaseTime: 1,
      tieBreakStrength: (side) => (side === 'player' ? 800 : 400),
    });
    for (let i = 0; i < 2000 && !strengthWin.isOver; i += 1) strengthWin.step(0.1, []);
    assert.equal(strengthWin.isOver, true);
    assert.equal(strengthWin.winner, 'player', '剩余战力更高的一方应在同帧双毁时获胜');
    assert.equal(strengthWin.bases.player.alive, false);
    assert.equal(strengthWin.bases.enemy.alive, false);

    const strengthDraw = new BaseBattle({
      map: buildMapByBiome('plains'),
      assaultPhaseTime: 1,
      tieBreakStrength: () => 500,
    });
    for (let i = 0; i < 2000 && !strengthDraw.isOver; i += 1) strengthDraw.step(0.1, []);
    assert.equal(strengthDraw.isOver, true);
    assert.equal(strengthDraw.winner, null, '双方剩余战力相同仍应判平局');
  });
});

describe('5. 基地模块边界', () => {
  it('src/base 纯逻辑：不依赖整合版 / 界面 / 渲染 / 音频，并由统一出口导出', () => {
    const baseDir = path.join(rootDir, 'src', 'base');
    const files = fs.readdirSync(baseDir).filter((f) => f.endsWith('.ts')).sort();
    assert.deepEqual(files, ['battle.ts', 'defense.ts', 'index.ts', 'placement.ts', 'spec.ts', 'types.ts', 'walls.ts']);
    const allowed = new Set([
      './types', './spec', './placement', './walls', './defense', './battle',
      '../mapModel', '../mapTerrain', '../weapons/catalog', '../weapons/formulas', '../weapons/types',
    ]);
    for (const f of files) {
      const code = fs.readFileSync(path.join(baseDir, f), 'utf8');
      for (const match of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        assert.ok(allowed.has(match[1]!), `${f} 不应依赖 ${match[1]}`);
      }
      assert.equal(/\b(document|window)\./.test(code), false, `${f} 不应操作 DOM`);
      assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(code), false, `${f} 不应包含渲染或音频`);
    }
    const indexCode = fs.readFileSync(path.join(baseDir, 'index.ts'), 'utf8');
    for (const mod of ['./types', './spec', './placement', './walls', './defense', './battle']) {
      assert.ok(indexCode.includes(`export * from '${mod}'`), `index.ts 缺少 ${mod} 的统一导出`);
    }
  });
});
