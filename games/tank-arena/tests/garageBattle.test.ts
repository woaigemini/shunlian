/**
 * 战斗车库选择与锁定机制测试：
 * - 车库数据模型：默认 6 车位编成、脏数据清洗、车位 → 蓝图转换全部合规；
 * - 车库锁定：每场战斗单台选择、快照隔离、序列化 / 反序列化、sessionStorage 生命周期；
 * - 战斗入口接入：beta.html / beta/main.ts / menu 主入口均包含车库选择链路。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { assembleUnit } from '../src/unit';
import {
  GARAGE_SLOTS,
  GARAGE_STORAGE_KEY,
  activeGarageOf,
  defaultSlotConfigs,
  findMatchingSlotId,
  garageSlotToBlueprint,
  garageSummaryText,
  loadGarages,
  makeDefaultPreset,
  type GarageStorage,
} from '../src/garage/garageModel';
import {
  BATTLE_GARAGE_LOCK_STORAGE_KEY,
  GARAGE_BATTLE_RULES,
  clearBattleGarageLock,
  createBattleGarageLock,
  isLockForBattle,
  parseBattleGarageLock,
  readBattleGarageLock,
  sanitizeBattleGarageLock,
  serializeBattleGarageLock,
  writeBattleGarageLock,
  type BattleGarageLockStorage,
} from '../src/game/garageBattle';

const PROJECT_ROOT = process.cwd();

class MemoryStorage implements GarageStorage, BattleGarageLockStorage {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('车库数据模型 · 默认编成与清洗', () => {
  it('默认车库固定 6 个车位：3 轻 / 装甲 + 2 中型 + 1 重型', () => {
    const preset = makeDefaultPreset();
    assert.equal(Object.keys(preset.slots).length, GARAGE_SLOTS.length);
    assert.equal(GARAGE_SLOTS.length, 6);
    assert.equal(GARAGE_SLOTS.filter((slot) => slot.klass === 'light').length, 3);
    assert.equal(GARAGE_SLOTS.filter((slot) => slot.klass === 'medium').length, 2);
    assert.equal(GARAGE_SLOTS.filter((slot) => slot.klass === 'heavy').length, 1);
    assert.equal(garageSummaryText(preset).includes('中型坦克×2'), true);
  });

  it('空存储首次读取会生成并写回默认车库', () => {
    const storage = new MemoryStorage();
    const stored = loadGarages(storage);
    assert.equal(stored.presets.length, 1);
    assert.equal(activeGarageOf(stored).name, '初始编队');
    const raw = storage.getItem(GARAGE_STORAGE_KEY);
    assert.ok(raw);
    const parsed = JSON.parse(raw!) as { presets: unknown[] };
    assert.equal(parsed.presets.length, 1);
  });

  it('损坏的 JSON / 非法车位配置被清洗回退到合法默认值', () => {
    const storage = new MemoryStorage();
    storage.setItem(GARAGE_STORAGE_KEY, '{not-valid-json');
    const fallback = loadGarages(storage);
    assert.equal(fallback.presets.length, 1);
    assert.equal(activeGarageOf(fallback).name, '初始编队');

    storage.setItem(
      GARAGE_STORAGE_KEY,
      JSON.stringify({
        activeId: 'garage-bad',
        presets: [
          {
            id: 'garage-bad',
            name: '脏数据车库',
            slots: {
              'light-1': {
                chassis: 'heavy-tank',
                weapon: 'not-a-weapon',
                secondaryWeapon: 'heavy-cannon',
                detector: 'unknown',
              },
            },
          },
        ],
      }),
    );
    const sanitized = loadGarages(storage);
    const garage = activeGarageOf(sanitized);
    const light1 = garage.slots['light-1'];
    assert.equal(light1.chassis, 'armored-car');
    assert.equal(light1.weapon, 'machine-gun');
    assert.equal(light1.secondaryWeapon, null);
    assert.equal(light1.detector, 'infrared');
    // 缺失的其余车位自动补齐
    assert.equal(Object.keys(garage.slots).length, GARAGE_SLOTS.length);
  });
});

describe('车库数据模型 · 车位转换战斗蓝图', () => {
  it('默认车库的 6 台坦克转换后全部为合规蓝图', () => {
    const garage = makeDefaultPreset();
    for (const slot of GARAGE_SLOTS) {
      const blueprint = garageSlotToBlueprint(garage, slot.id);
      const assembled = assembleUnit(blueprint);
      const issueText = assembled.issues.map((issue) => issue.message).join(' / ');
      assert.equal(assembled.compatible, true, `${slot.label} 蓝图不合规：${issueText}`);
      assert.equal(blueprint.profile, defaultSlotConfigs()[slot.id].chassis);
    }
  });

  it('主 / 副武器与探测器按车位配置写入蓝图，单炮位底盘不生成副炮位', () => {
    const garage = makeDefaultPreset();
    const medium = garageSlotToBlueprint(garage, 'medium-1');
    assert.equal(medium.slots[0]?.weaponId, 'standard-cannon');
    assert.equal(medium.slots[1]?.weaponId, 'machine-gun');
    assert.equal(medium.detector?.kind, 'radar');

    const light = garageSlotToBlueprint(garage, 'light-1');
    assert.equal(light.slots.length, 1);
    assert.equal(light.slots[0]?.weaponId, 'machine-gun');
    assert.equal(light.detector?.kind, 'infrared');
  });

  it('菜单配装查询能命中对应车位（无配装时默认中型位 1）', () => {
    const garage = makeDefaultPreset();
    assert.equal(findMatchingSlotId(garage, {}), 'medium-1');
    assert.equal(
      findMatchingSlotId(garage, { chassis: 'heavy-tank', weapon: 'heavy-cannon', detector: 'radar' }),
      'heavy-1',
    );
    assert.equal(
      findMatchingSlotId(garage, { chassis: 'light-tank', weapon: 'machine-gun', detector: 'infrared' }),
      'light-3',
    );
  });
});

describe('战斗车库锁定 · 快照与生命周期', () => {
  it('每场战斗生成单台锁定快照，规则要求确认即锁定', () => {
    assert.equal(GARAGE_BATTLE_RULES.pickPerBattle, 1);
    assert.equal(GARAGE_BATTLE_RULES.lockOnConfirm, true);
    assert.equal(GARAGE_BATTLE_RULES.unlockAfterBattle, true);

    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'medium-1', 'battle-a', 1700000000000);
    assert.equal(lock.version, 1);
    assert.equal(lock.battleId, 'battle-a');
    assert.equal(lock.slotId, 'medium-1');
    assert.equal(lock.slotLabel, '中型位 1');
    assert.equal(lock.blueprint.slots[0]?.weaponId, 'standard-cannon');
    assert.equal(assembleUnit(lock.blueprint).compatible, true);
  });

  it('锁定快照与车库数据隔离：战斗中选择后修改车库不影响本场', () => {
    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'medium-1', 'battle-immutable');
    garage.slots['medium-1'] = {
      chassis: 'medium-tank',
      weapon: 'machine-gun',
      secondaryWeapon: null,
      detector: 'infrared',
    };
    assert.equal(lock.blueprint.slots[0]?.weaponId, 'standard-cannon');
    assert.equal(lock.blueprint.detector?.kind, 'radar');
  });

  it('非法战斗 ID / 未知车位 / 缺失车位拒绝锁定', () => {
    const garage = makeDefaultPreset();
    assert.throws(() => createBattleGarageLock(garage, 'medium-1', '   '), /战斗会话 ID 不能为空/);
    assert.throws(() => createBattleGarageLock(garage, 'unknown-slot', 'battle-unknown'), /未知车库车位/);
    delete garage.slots['medium-1'];
    assert.throws(() => createBattleGarageLock(garage, 'medium-1', 'battle-missing'), /缺少中型位 1配置/);
  });

  it('序列化往返保持快照内容，脏数据全部拒绝', () => {
    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'heavy-1', 'battle-parse', 42);
    const parsed = parseBattleGarageLock(serializeBattleGarageLock(lock));
    assert.deepEqual(parsed, lock);

    assert.equal(parseBattleGarageLock(null), null);
    assert.equal(parseBattleGarageLock('{broken'), null);
    assert.equal(sanitizeBattleGarageLock(null), null);
    assert.equal(sanitizeBattleGarageLock({}), null);
    assert.equal(sanitizeBattleGarageLock({ ...lock, version: 2 }), null);
    assert.equal(sanitizeBattleGarageLock({ ...lock, blueprint: null }), null);
  });

  it('sessionStorage 生命周期：同场可恢复、异场不可复用、可主动清除', () => {
    const storage = new MemoryStorage();
    const garage = makeDefaultPreset();
    const lockA = createBattleGarageLock(garage, 'light-2', 'battle-1');
    writeBattleGarageLock(lockA, storage);
    assert.equal(storage.getItem(BATTLE_GARAGE_LOCK_STORAGE_KEY) !== null, true);
    assert.deepEqual(readBattleGarageLock('battle-1', storage), lockA);
    assert.equal(readBattleGarageLock('battle-2', storage), null);

    const lockB = createBattleGarageLock(garage, 'heavy-1', 'battle-2');
    assert.equal(isLockForBattle(lockB, 'battle-2'), true);
    writeBattleGarageLock(lockB, storage);
    assert.deepEqual(readBattleGarageLock('battle-2', storage), lockB);
    assert.equal(readBattleGarageLock('battle-1', storage), null);

    storage.setItem(BATTLE_GARAGE_LOCK_STORAGE_KEY, '{broken');
    assert.equal(readBattleGarageLock('battle-2', storage), null);
    clearBattleGarageLock(storage);
    assert.equal(storage.getItem(BATTLE_GARAGE_LOCK_STORAGE_KEY), null);
  });
});

describe('战斗入口 · 车库选择接入', () => {
  it('beta.html 提供车库选择遮罩和本场出战徽标', () => {
    const html = fs.readFileSync(path.join(PROJECT_ROOT, 'beta.html'), 'utf8');
    assert.match(html, /id="garage-select-overlay"/);
    assert.match(html, /id="beta-garage-chip"/);
  });

  it('beta 入口先读锁定 / 再弹选择，确认后写入锁定并创建战斗', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/beta/main.ts'), 'utf8');
    assert.match(source, /readBattleGarageLock/);
    assert.match(source, /showGarageSelect/);
    assert.match(source, /writeBattleGarageLock/);
    assert.match(source, /launchSingleBattle\(lock\.blueprint, lock\)/);
  });

  it('主菜单每次进入战斗都生成新的 battle 会话 ID', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/menuUi/main.ts'), 'utf8');
    assert.match(source, /params\.set\('battle'/);
  });
});