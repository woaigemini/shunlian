/**
 * 整合自检：统一入口、注册表、快照与文件完整性
 *
 * 确保其他 agent 拿到的「公开整合版」没有缺件：
 * - 全部机制登记；
 * - 注册表 params 与源模块同一引用；
 * - JSON 快照可序列化且稳定；
 * - 源码 / 测试 / 调试页 / 快照脚本 / 公告板真实存在；
 * - 统一入口不依赖 DOM。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_REVERSE_SHIFT_FEEL,
  GARAGE_BATTLE_RULES,
  MECHANIC_REGISTRY,
  SECONDARY_WEAPON_RULES,
  STAR_OVERDRIVE,
  STAR_PER_LEVEL,
  STAR_RULES,
  TURRET_CHARGE_MAGAZINE,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_RULES,
  createMechanicsSnapshot,
  formatMechanicsSummary,
  mechanicById,
} from '../../../src/game/mechanics';
import { defineSuite } from '../checks';

const PROJECT_ROOT = process.cwd();

export function runIntegrationSuite() {
  return defineSuite(
    'integration',
    '整合自检',
    '统一机制入口、注册表、JSON 快照与公开文件完整性',
    (c) => {
      c.check('integration-registry', '全部机制登记且 ID 唯一', () => {
        assert.deepEqual(
          MECHANIC_REGISTRY.map((mechanic) => mechanic.id).sort(),
          ['bot-programs', 'garage-battle-lock', 'neural-ai', 'reverse-shift', 'secondary-weapon', 'star-system', 'turret-charge'],
        );
        for (const mechanic of MECHANIC_REGISTRY) {
          assert.ok(mechanic.name.length > 0, `${mechanic.id} 缺少中文名`);
          assert.ok(mechanic.summary.length >= 20, `${mechanic.id} 说明过短`);
          assert.ok(mechanic.debugAnchor.startsWith('mech-'), `${mechanic.id} 调试锚点格式错误`);
          assert.ok(Object.keys(mechanic.params).length > 0, `${mechanic.id} 参数对象为空`);
        }
      });

      c.check('integration-params-identity', '注册表 params 直接引用源模块常量（无漂移副本）', () => {
        assert.equal(mechanicById('star-system')!.params.rules, STAR_RULES);
        assert.equal(mechanicById('star-system')!.params.perLevel, STAR_PER_LEVEL);
        assert.equal(mechanicById('star-system')!.params.overdrive, STAR_OVERDRIVE);
        assert.equal(mechanicById('turret-charge')!.params.magazine, TURRET_CHARGE_MAGAZINE);
        assert.equal(mechanicById('turret-charge')!.params.minHold, TURRET_CHARGE_MIN_HOLD);
        assert.equal(mechanicById('turret-charge')!.params.weapons, TURRET_CHARGE_RULES);
        assert.equal(mechanicById('secondary-weapon')!.params.rules, SECONDARY_WEAPON_RULES);
        assert.equal(mechanicById('reverse-shift')!.params.feel, DEFAULT_REVERSE_SHIFT_FEEL);
        assert.equal(mechanicById('garage-battle-lock')!.params.rules, GARAGE_BATTLE_RULES);
      });

      c.check('integration-snapshot', 'JSON 快照结构稳定、可序列化、两次生成完全一致', () => {
        const first = createMechanicsSnapshot();
        const second = createMechanicsSnapshot();
        assert.equal(first.schema, 1);
        assert.equal(first.count, MECHANIC_REGISTRY.length);
        assert.deepEqual(second, first);
        assert.deepEqual(JSON.parse(JSON.stringify(first)), first);
        const lines = formatMechanicsSummary().split('\n');
        assert.equal(lines.length, MECHANIC_REGISTRY.length);
      });

      c.check('integration-files', '源码 / 测试 / 调试页 / 快照脚本 / 公告板全部存在', () => {
        const required = [
          'src/game/mechanics.ts',
          'mechanics-debug.html',
          'scripts/mechanics-snapshot.mjs',
          'MECHANICS_LAB.md',
          'tests/mechanics.test.ts',
        ];
        for (const file of required) {
          assert.ok(fs.existsSync(path.resolve(PROJECT_ROOT, file)), `缺少 ${file}`);
        }
        for (const mechanic of MECHANIC_REGISTRY) {
          assert.ok(
            fs.existsSync(path.resolve(PROJECT_ROOT, mechanic.sourceFile)),
            `缺少源码 ${mechanic.sourceFile}`,
          );
          for (const testFile of mechanic.testFiles) {
            assert.ok(fs.existsSync(path.resolve(PROJECT_ROOT, testFile)), `缺少测试 ${testFile}`);
          }
        }
      });

      c.check('integration-pure-entry', '统一入口为纯逻辑聚合：不引用 DOM / Canvas / 随机数', () => {
        const source = fs.readFileSync(path.resolve(PROJECT_ROOT, 'src/game/mechanics.ts'), 'utf8');
        assert.ok(!/document|window|CanvasRenderingContext2D/.test(source), '统一入口不应依赖 DOM');
        assert.ok(!/Math\.random/.test(source), '统一入口不应包含随机数');
      });

      c.check('integration-test-count', '公开测试文件实际包含全部机制的用例', () => {
        const expected = [
          'tests/starSystem.test.ts',
          'tests/chargeShot.test.ts',
          'tests/secondaryWeapon.test.ts',
          'tests/controlDebug.test.ts',
          'tests/garageBattle.test.ts',
        ];
        for (const file of expected) {
          const source = fs.readFileSync(path.resolve(PROJECT_ROOT, file), 'utf8');
          assert.ok(source.includes('describe('), `${file} 缺少测试分组`);
        }
      });
    },
  );
}