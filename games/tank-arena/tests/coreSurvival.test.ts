/**
 * 底盘独立血条与核心爆炸（殉爆）纯逻辑测试
 *
 * 运行方式：npm test（scripts/run-tests.mjs，esbuild 打包 + node --test）
 * 全部在无 DOM 的 Node 环境运行。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  coreEnergy,
  hullMaxHp,
  coreOnlyBlastRadius,
  coreBlastRadius,
  evaluateCoreBlast,
} from '../src/chassis/coreExplosion';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  computeUnitSurvival,
  createHullLifeState,
  applyDamageToHull,
  applyWeaponHitToHull,
  syncHullMaxHp,
  repairHull,
  resolveCoreExplosion,
  previewWeaponShotsToKillHull,
  type UnitBlueprint,
} from '../src/unit/index';
import { CORE_POWER_PEAKS } from '../src/chassis/corePower';
import { WEAPON_CATALOG } from '../src/weapons/catalog';

function unitWith(profile: UnitBlueprint['profile'], armorMm: number, weapons: (string | null)[], coreSpec?: number): UnitBlueprint {
  const bp = createDefaultUnitBlueprint(profile);
  bp.armorThickness = armorMm;
  if (coreSpec !== undefined) bp.coreSpec = coreSpec;
  bp.slots = weapons.map((w) =>
    createSlotAssembly(w as Parameters<typeof createSlotAssembly>[0], { installed: w !== null }),
  );
  return bp;
}

describe('底盘独立血条与核心殉爆公式', () => {
  it('血条上限独立于装甲厚度：只随车体规模 S 变化', () => {
    assert.equal(hullMaxHp(0.8), 800);
    assert.equal(hullMaxHp(1.0), 1000);
    assert.equal(hullMaxHp(1.2), 1200);
    assert.equal(hullMaxHp(1.5), 1500);

    const thin = assembleUnit(unitWith('light-tank', 10, ['light-cannon']));
    const thick = assembleUnit(unitWith('light-tank', 180, ['light-cannon']));
    const sThin = computeUnitSurvival(thin);
    const sThick = computeUnitSurvival(thick);
    assert.equal(sThin.maxHullHp, sThick.maxHullHp, '只改装甲厚度不应改变底盘血条上限');
    assert(sThick.hullDefense > sThin.hullDefense * 5, '厚装甲应显著提高抗穿防御值');
  });

  it('核心能量与纯核心爆炸范围随核心规格单调增长（四峰梯度递增）', () => {
    assert.equal(coreEnergy(0), 20);
    assert.equal(coreEnergy(0.5), 60);
    assert.equal(coreEnergy(1), 100);
    assert(coreEnergy(0.2) > coreEnergy(0.1));

    const radii = CORE_POWER_PEAKS.map((p) => coreOnlyBlastRadius(p.x));
    for (let i = 1; i < radii.length; i += 1) {
      assert(radii[i] > radii[i - 1], `峰 ${i + 1} 的核心爆炸基础范围应大于峰 ${i}`);
    }
    assert(radii[0] >= 1.5 && radii[3] <= 4.0);
  });

  it('爆炸范围取决于核心能量，同时考虑炮台伤害加成', () => {
    const spec = CORE_POWER_PEAKS[2].x; // 同一核心
    const rCoreOnly = coreBlastRadius(spec, 0);
    const rMachineGun = coreBlastRadius(spec, WEAPON_CATALOG['machine-gun'].damage);
    const rHeavy = coreBlastRadius(spec, WEAPON_CATALOG['heavy-cannon'].damage);

    assert(rCoreOnly < rMachineGun && rMachineGun < rHeavy, '炮台伤害越大殉爆范围越大');
    // 主项仍由核心能量主导：换机枪到重炮（伤害差 500）的额外半径不超过总半径的 25%
    assert((rHeavy - rCoreOnly) / rHeavy < 0.25);

    const mgUnit = assembleUnit(unitWith('medium-tank', 80, ['machine-gun'], spec));
    const heavyUnit = assembleUnit(unitWith('medium-tank', 80, ['heavy-cannon'], spec));
    const mgSurv = computeUnitSurvival(mgUnit);
    const hvSurv = computeUnitSurvival(heavyUnit);

    assert.equal(hvSurv.turretDamageSum, WEAPON_CATALOG['heavy-cannon'].damage);
    assert(hvSurv.blastRadius > mgSurv.blastRadius);
    assert(hvSurv.centerRawDamage > mgSurv.centerRawDamage + 250, '重炮殉爆应带来明显的额外爆炸伤害');
  });

  it('多炮塔位武器的“炮台伤害”累加进爆炸伤害基数', () => {
    const single = assembleUnit(unitWith('heavy-tank', 110, ['light-cannon']));
    const dual = assembleUnit(unitWith('heavy-tank', 110, ['light-cannon', 'heavy-cannon']));
    const sSingle = computeUnitSurvival(single);
    const sDual = computeUnitSurvival(dual);

    assert(Math.abs(sSingle.turretDamageSum - single.summary.totalAlphaDamage) < 1e-9);
    assert(Math.abs(sDual.turretDamageSum - (95 + 520)) < 1e-9);
    assert(sDual.blastRadius > sSingle.blastRadius);
    assert(sDual.centerRawDamage > sSingle.centerRawDamage + 200);
  });

  it('爆炸伤害随距离衰减、超出范围与墙体遮挡伤害为 0、受目标防御影响', () => {
    const base = { coreSpec: 0.89, turretDamage: 300, turretPenetration: 200, targetDefense: 160 };
    const r = coreBlastRadius(base.coreSpec, base.turretDamage);
    const near = evaluateCoreBlast({ ...base, distance: 0.2 });
    const edge = evaluateCoreBlast({ ...base, distance: r });
    const outside = evaluateCoreBlast({ ...base, distance: r + 0.05 });
    const hardTarget = evaluateCoreBlast({ ...base, distance: 0.5, targetDefense: 340 });
    const softTarget = evaluateCoreBlast({ ...base, distance: 0.5, targetDefense: 30 });
    const occluded = evaluateCoreBlast({ ...base, distance: 0.5, occluded: true });

    assert(near.damage > edge.damage && edge.damage > 0, '爆心比边缘伤害高，边缘仍有伤害');
    assert(outside.withinRange === false && outside.damage === 0, '超出爆炸范围不受伤害');
    assert(hardTarget.damage < softTarget.damage && softTarget.damage < near.damage * 1.1);
    assert(occluded.damage === 0 && occluded.withinRange === false);
  });

  it('厚甲通过防御值挡下打不穿的炮弹（不掉血），血量打空只触发一次核心爆炸', () => {
    const u = assembleUnit(unitWith('light-tank', 200, ['standard-cannon']));
    const surv = computeUnitSurvival(u);
    const life = createHullLifeState(surv.maxHullHp);

    // 机枪穿深 85 打 200mm（360 DEF）→ 未击穿，0 伤害不掉血
    const mgShot = applyWeaponHitToHull(life, WEAPON_CATALOG['machine-gun'], surv.hullDefense, 0);
    assert(mgShot.hit.blocked && mgShot.damageTaken === 0 && life.hp === life.maxHp);
    assert.equal(life.coreDestroyed, false);

    // 重炮连续射击直到打爆血条
    let detonations = 0;
    for (let i = 0; i < 20 && !life.coreDestroyed; i += 1) {
      const shot = applyWeaponHitToHull(life, WEAPON_CATALOG['heavy-cannon'], surv.hullDefense, 0);
      if (shot.coreDestroyedNow) detonations += 1;
    }
    assert.equal(life.coreDestroyed, true);
    assert.equal(life.hp, 0);
    assert.equal(detonations, 1, '血条打空应恰好触发一次核心爆炸');

    // 已爆残骸再挨打不重复爆炸
    const after = applyDamageToHull(life, 5000);
    assert.equal(after.coreDestroyedNow, false);

    // 修理后满血恢复，可再次受击摧毁
    repairHull(life);
    assert.equal(life.hp, life.maxHp);
    assert.equal(life.coreDestroyed, false);
    const killPreview = previewWeaponShotsToKillHull(life.maxHp, WEAPON_CATALOG['heavy-cannon'], surv.hullDefense, 0);
    assert(Number.isFinite(killPreview.shots) && killPreview.shots >= 1);
  });

  it('配置变化调整血条上限时按比例保留剩余血量且不复活已损毁核心', () => {
    const life = createHullLifeState(1000);
    applyDamageToHull(life, 250); // 剩 750 / 1000 = 75%
    syncHullMaxHp(life, 1200, true);
    assert(Math.abs(life.hp - 900) < 1e-9 && life.maxHp === 1200);

    applyDamageToHull(life, 9999);
    assert(life.coreDestroyed);
    syncHullMaxHp(life, 1500, true);
    assert.equal(life.hp, 0);
    assert.equal(life.coreDestroyed, true, '已损毁核心不能靠改上限自动复活');
  });

  it('resolveCoreExplosion 对半径内目标按距离与防御扣血，不改输入对象并返回摧毁列表', () => {
    const u = assembleUnit(unitWith('heavy-tank', 110, ['heavy-cannon', 'heavy-cannon'], CORE_POWER_PEAKS[3].x));
    const surv = computeUnitSurvival(u);
    const r = surv.blastRadius;
    const targets = [
      { id: 'near', x: 5, y: 5, defense: 72, hp: 1000 }, // 爆心处薄甲 → 重伤或摧毁
      { id: 'mid', x: 5 + r * 0.6, y: 5, defense: 162, hp: 1000 }, // 60% 半径处中甲
      { id: 'far', x: 5 + r + 2, y: 5, defense: 72, hp: 1000 }, // 范围外
    ];
    const snapshot = JSON.parse(JSON.stringify(targets));
    const outcome = resolveCoreExplosion(u, { x: 5, y: 5 }, targets);

    assert(Math.abs(outcome.radius - surv.blastRadius) < 1e-9);
    assert.equal(outcome.results.length, 3);
    const [near, mid, far] = outcome.results;
    assert(near && mid && far);
    assert(near.inRange && near.damage > mid.damage && mid.inRange);
    assert(!far.inRange && far.damage === 0 && far.hpAfter === far.hpBefore);
    assert(near.destroyed && outcome.destroyedIds.includes('near'), '近处薄甲靶应被重核双炮殉爆摧毁');
    // 纯函数：调用者传入的 targets 未被原地修改
    assert.deepEqual(targets, snapshot);
  });

  it('src/chassis/coreExplosion.ts 保持零外部 import（符合底盘隔离规则）', () => {
    const raw = fs.readFileSync(path.join(process.cwd(), 'src/chassis/coreExplosion.ts'), 'utf8');
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert(!/(?:from|import)\s*\(?\s*['"]/.test(code), '底盘核心爆炸公式不应 import 任何外部模块');
  });
});
