/**
 * 炮台蓄力检查（纯函数 + GameSim 实战链路）
 *
 * 覆盖：
 * - 四武器蓄力参数完整性与机制差异；
 * - 弹丸数档位、扇形偏移、副武器射速惩罚联动；
 * - 蓄力 DPS 与普通持续 DPS 的平衡标定；
 * - 按住蓄力 → 松开齐射 → 专属弹库 / 共享冷却；
 * - 短按取消、满蓄自动释放、双武器同平台齐射；
 * - 确定性模式下齐射弹道可复现。
 */

import assert from 'node:assert/strict';
import { GameSim, type StepInput } from '../../../src/game/sim';
import {
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_RULES,
  chargeFanOffsets,
  chargeRateScale,
  chargeShotCount,
  chargeShotCountByRatio,
  getTurretChargeSpec,
} from '../../../src/game/mechanics';
import { buildMapByBiome } from '../../../src/maps';
import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../../../src/unit';
import { WEAPON_CATALOG } from '../../../src/weapons/catalog';
import { weaponSustainedDps } from '../../../src/weapons/formulas';
import { defineSuite } from '../checks';

const DT = 1 / 60;
const NO_INTENT = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

function singleCar(weapon: 'machine-gun' | 'light-cannon' | 'standard-cannon' | 'heavy-cannon'): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', '蓄力测试车');
  bp.slots = [createSlotAssembly(weapon)];
  return bp;
}

function dualCar(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', '双武器蓄力测试车');
  bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
  return bp;
}

function makeSim(playerBlueprint: UnitBlueprint): { sim: GameSim; base: StepInput } {
  const sim = new GameSim({
    map: buildMapByBiome('plains'),
    playerBlueprint,
    enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
    baseEnabled: false,
  });
  const base: StepInput = {
    dt: DT,
    chassisIntent: NO_INTENT,
    mouseAim: { x: sim.enemySim.x, y: sim.enemySim.y },
    fireHeld: false,
    chargeHeld: false,
    enemyFire: false,
  };
  return { sim, base };
}

function chargeToFull(sim: GameSim, base: StepInput): void {
  sim.step({ ...base, chargeHeld: true });
  for (let i = 0; i < 240; i += 1) {
    if (sim.player.charge >= sim.player.chargeDuration - 1e-6) break;
    sim.step({ ...base, chargeHeld: true });
  }
}

function playerShells(sim: GameSim): number {
  return sim.shells.filter((shell) => shell.ownerKey === 'player').length;
}

export function runTurretChargeSuite() {
  return defineSuite(
    'turret-charge',
    '炮台蓄力齐射',
    '四武器蓄力参数、弹丸档位、DPS 标定与 GameSim 齐射链路',
    (c) => {
      c.check('charge-specs', '四种武器均有独立蓄力机制且参数互相区分', () => {
        for (const id of ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'] as const) {
          const spec = getTurretChargeSpec(id);
          assert.ok(spec, `${id} 应有蓄力参数`);
          assert.ok(spec.label.length > 0, `${id} 缺少机制短名`);
          assert.ok(spec.maxShots > spec.minShots, `${id} 满蓄发数应大于最小档`);
          assert.ok(spec.chargeTime > spec.minChargeTime, `${id} 蓄力时间应大于最小蓄力时间`);
          assert.ok(spec.cooldown > 0, `${id} 应有蓄力冷却`);
          assert.equal(chargeShotCount(spec, 0), 1);
          assert.equal(chargeShotCount(spec, spec.minChargeTime * 0.5), 1);
          assert.equal(chargeShotCount(spec, spec.chargeTime), spec.maxShots);
        }
        assert.equal(TURRET_CHARGE_RULES['standard-cannon'].visual, 'salvo');
        assert.equal(TURRET_CHARGE_RULES['heavy-cannon'].visual, 'ap');
        assert.equal(TURRET_CHARGE_RULES['heavy-cannon'].pattern, 'cluster');
        assert.ok(
          TURRET_CHARGE_RULES['machine-gun'].maxShots > TURRET_CHARGE_RULES['light-cannon'].maxShots,
        );
        assert.ok(TURRET_CHARGE_MIN_HOLD > 0 && TURRET_CHARGE_MIN_HOLD < 0.2);
      });

      c.check('charge-shot-count', '蓄力档位按比例映射弹丸数：比例 0 → 1 发，满蓄 → maxShots', () => {
        const spec = TURRET_CHARGE_RULES['standard-cannon'];
        assert.equal(chargeShotCountByRatio(spec, 0.05), 1);
        assert.equal(chargeShotCountByRatio(spec, 0.5), 3);
        assert.equal(chargeShotCountByRatio(spec, 1), 4);
        assert.equal(chargeShotCountByRatio(spec, 2), 4, '超过满蓄应钳制在 maxShots');
      });

      c.check('charge-fan-offsets', '扇形展开左右对称；重炮集束在确定性模式下沿同一方向', () => {
        const offsets = chargeFanOffsets(4, 3, true);
        assert.equal(offsets.length, 4);
        assert.ok(Math.abs(offsets[0]! + offsets[3]!) < 1e-12);
        assert.ok(Math.abs(offsets[1]! + offsets[2]!) < 1e-12);
        assert.deepEqual(chargeFanOffsets(4, 3, true), offsets);
        assert.deepEqual(chargeFanOffsets(3, 0.9, true, Math.random, 'cluster'), [0, 0, 0]);
      });

      c.check('charge-rate-scale', '副武器射速惩罚正确放大蓄力节奏：射速 ×0.5 → 蓄力 ×2', () => {
        // 使用当前标准炮射击间隔作为基准，避免武器数值调整后测试仍停留在旧的 1.9s
        const standardInterval = WEAPON_CATALOG['standard-cannon'].fireInterval;
        assert.equal(chargeRateScale(standardInterval, standardInterval), 1);
        assert.equal(chargeRateScale(standardInterval, standardInterval * 2), 0.5);
        assert.ok(Math.abs(chargeRateScale(standardInterval, standardInterval / 0.8) - 0.8) < 1e-9);
        assert.ok(Math.abs(chargeRateScale(standardInterval, standardInterval / 0.5) - 0.5) < 1e-9);
      });

      c.check('charge-dps-balance', '满蓄持续 DPS 不高于普通射击，四武器均保持最低 55% 持续输出', () => {
        const ratios: string[] = [];
        for (const id of ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'] as const) {
          const weapon = WEAPON_CATALOG[id];
          const spec = TURRET_CHARGE_RULES[id];
          const normalDps = weaponSustainedDps(weapon);
          const volley = spec.maxShots * weapon.damage * spec.damageScale;
          const chargeDps = volley / Math.max(1e-9, spec.chargeTime + spec.cooldown);
          const ratio = chargeDps / Math.max(1e-9, normalDps);
          ratios.push(`${id}=${(ratio * 100).toFixed(1)}%`);
          assert.ok(ratio > 0.55, `${id} 蓄力 DPS 过低：${(ratio * 100).toFixed(1)}%`);
          assert.ok(ratio <= 1.02, `${id} 蓄力 DPS 不应高于普通射击：${(ratio * 100).toFixed(1)}%`);
        }
        assert.ok(ratios.length === 4);
      });

      c.check('charge-cooldown-calibration', '四武器蓄力共享冷却全部按本轮大胆延长后的口径生效', () => {
        const expected: Record<string, number> = {
          'machine-gun': 3.0,
          'light-cannon': 2.5,
          'standard-cannon': 5.5,
          'heavy-cannon': 4.8,
        };
        for (const [id, cooldown] of Object.entries(expected)) {
          const spec = TURRET_CHARGE_RULES[id as keyof typeof TURRET_CHARGE_RULES];
          assert.ok(Math.abs(spec.cooldown - cooldown) < 1e-9, `${id} 蓄力冷却应为 ${cooldown}s，实际 ${spec.cooldown}`);
        }
      });

      c.check('charge-standard-reload-calibration', '标准炮换弹 CD 2.2s、蓄力冷却 5.5s、单发伤害 ×0.50 的持续 DPS 标定一致', () => {
        const weapon = WEAPON_CATALOG['standard-cannon'];
        const spec = TURRET_CHARGE_RULES['standard-cannon'];
        assert.ok(Math.abs(weapon.reloadTime - 2.2) < 1e-9, `标准炮换弹应为 2.2s，实际 ${weapon.reloadTime}`);
        assert.ok(Math.abs(spec.cooldown - 5.5) < 1e-9, `标准炮蓄力冷却应为 5.5s，实际 ${spec.cooldown}`);
        assert.ok(Math.abs(spec.damageScale - 0.5) < 1e-9, `标准炮蓄力单发伤害倍率应为 0.50，实际 ${spec.damageScale}`);
        const normalDps = weaponSustainedDps(weapon);
        const chargeDps = (spec.maxShots * weapon.damage * spec.damageScale) / (spec.chargeTime + spec.cooldown);
        const diff = Math.abs(chargeDps - normalDps) / Math.max(1e-9, normalDps);
        assert.ok(diff <= 0.4, `蓄力 / 普通 DPS 偏差 ${(diff * 100).toFixed(1)}% 超出 ±40%`);
      });

      c.check('charge-heavy-calibration', '重炮蓄力单发伤害 ×0.60、冷却 4.8s 的持续 DPS 标定一致', () => {
        const weapon = WEAPON_CATALOG['heavy-cannon'];
        const spec = TURRET_CHARGE_RULES['heavy-cannon'];
        assert.ok(Math.abs(spec.damageScale - 0.6) < 1e-9, `重炮蓄力单发伤害倍率应为 0.60，实际 ${spec.damageScale}`);
        assert.ok(Math.abs(spec.cooldown - 4.8) < 1e-9, `重炮蓄力冷却应为 4.8s，实际 ${spec.cooldown}`);
        const normalDps = weaponSustainedDps(weapon);
        const chargeDps = (spec.maxShots * weapon.damage * spec.damageScale) / (spec.chargeTime + spec.cooldown);
        const diff = Math.abs(chargeDps - normalDps) / Math.max(1e-9, normalDps);
        assert.ok(diff <= 0.3, `蓄力 / 普通 DPS 偏差 ${(diff * 100).toFixed(1)}% 超出 ±30%`);
      });

      c.check('charge-gamesim-full', '标准炮满蓄齐射：4 发、只耗 1 发蓄力弹、普通弹匣不动、进入共享冷却', () => {
        const { sim, base } = makeSim(singleCar('standard-cannon'));
        const spec = getTurretChargeSpec('standard-cannon')!;
        const cannon = sim.player.turrets[0]!;
        assert.equal(sim.player.chargeAmmo, 1);
        assert.equal(cannon.ammo, 1);
        chargeToFull(sim, base);
        assert.ok(sim.player.chargeActive, '蓄力中应保持激活');
        sim.step({ ...base, chargeHeld: false });
        const shells = sim.shells.filter((shell) => shell.ownerKey === 'player' && shell.slotIndex === 0);
        assert.equal(shells.length, spec.maxShots, `满蓄应射 ${spec.maxShots} 发`);
        assert.equal(cannon.ammo, 1, '蓄力不应消耗普通弹药');
        assert.equal(cannon.reloadLeft, 0, '蓄力不应触发普通换弹');
        assert.equal(sim.player.chargeAmmo, 0, '一轮齐射消耗 1 发蓄力弹');
        assert.ok(sim.player.chargeCooldown > 0, '释放后应进入蓄力冷却');
        assert.equal(sim.player.chargeActive, false);
        const events = sim.drainEvents();
        assert.ok(
          events.some(
            (event) => event.type === 'chargeRelease' && event.owner === 'player' && event.shots === spec.maxShots,
          ),
          '应发出 chargeRelease 事件',
        );
        const baseWeapon = WEAPON_CATALOG['standard-cannon'];
        for (const shell of shells) {
          assert.equal(shell.chargeVisual, 'salvo');
          assert.ok(Math.abs(shell.weapon.damage - baseWeapon.damage * spec.damageScale) < 1e-9);
          assert.equal(shell.weapon.penetration, baseWeapon.penetration);
        }
      });

      c.check('charge-gamesim-short', '短按不足最小蓄力时间：取消且不消耗弹库 / 不触发冷却', () => {
        const { sim, base } = makeSim(singleCar('standard-cannon'));
        sim.step({ ...base, chargeHeld: true });
        sim.step({ ...base, chargeHeld: true });
        sim.step({ ...base, chargeHeld: false });
        assert.equal(playerShells(sim), 0, '误触不应发射');
        assert.equal(sim.player.chargeAmmo, 1, '取消不消耗蓄力弹');
        assert.equal(sim.player.chargeCooldown, 0, '取消不触发冷却');
        assert.equal(sim.player.turrets[0]!.ammo, 1, '普通弹匣应完整');
      });

      c.check('charge-gamesim-auto-release', '满蓄后继续按住 fullHoldTime 自动释放，不能无限保持', () => {
        const { sim, base } = makeSim(singleCar('standard-cannon'));
        const spec = getTurretChargeSpec('standard-cannon')!;
        const frames = Math.ceil((spec.chargeTime + spec.fullHoldTime + 0.1) / DT);
        for (let i = 0; i < frames; i += 1) sim.step({ ...base, chargeHeld: true });
        assert.equal(sim.player.chargeActive, false, '超时后应自动释放');
        assert.equal(sim.player.chargeAmmo, 0);
        assert.equal(sim.stats.shots, spec.maxShots);
      });

      c.check('charge-dual-platform', '同平台主炮 + 副炮：蓄力时长取更慢武器，同帧齐射、只耗 1 发弹', () => {
        const { sim, base } = makeSim(dualCar());
        const spec = getTurretChargeSpec('standard-cannon')!;
        assert.equal(sim.player.turrets.length, 2);
        chargeToFull(sim, base);
        assert.ok(sim.player.chargeDuration > spec.chargeTime, '副武器射速惩罚应拉长平台满蓄时长');
        sim.step({ ...base, chargeHeld: false });
        const slot0 = sim.shells.filter((shell) => shell.ownerKey === 'player' && shell.slotIndex === 0).length;
        const slot1 = sim.shells.filter((shell) => shell.ownerKey === 'player' && shell.slotIndex === 1).length;
        assert.ok(slot0 > 0, '主炮应参与齐射');
        assert.ok(slot1 > 0, '副炮应参与齐射');
        assert.equal(sim.player.chargeAmmo, 0, '整座炮台只消耗 1 发蓄力弹');
        assert.ok(sim.player.chargeCooldown > 0);
      });

      c.check('charge-deterministic', '确定性模式下相同输入产生完全一致的齐射弹道', () => {
        const run = (): number[] => {
          const sim = new GameSim({
            map: buildMapByBiome('plains'),
            playerBlueprint: singleCar('standard-cannon'),
            enemyBlueprint: createDefaultUnitBlueprint('light-tank'),
            baseEnabled: false,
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
            .filter((shell) => shell.ownerKey === 'player' && shell.slotIndex === 0)
            .map((shell) => Math.round(Math.atan2(shell.vy, shell.vx) * 1e9) / 1e9);
        };
        assert.deepEqual(run(), run());
      });
    },
  );
}