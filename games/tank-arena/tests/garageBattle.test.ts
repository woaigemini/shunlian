/**
 * 战斗车库选择与锁定机制测试：
 * - 车库数据模型：默认 6 车位编成（3 轻/装甲 + 2 中 + 1 重）、脏数据清洗、车库 → 6 台蓝图；
 * - 车库锁定：整车库快照、编成校验、序列化 / 反序列化、sessionStorage 生命周期；
 * - 战斗入口接线：选择完整车库、GameApp 接收 playerGarage 队列并按顺序补车。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { assembleUnit } from '../src/unit';
import { buildMapByBiome } from '../src/maps';
import { GameSim } from '../src/game/sim';
import {
  GARAGE_SELECTED_SLOT_STORAGE_KEY,
  GARAGE_SLOTS,
  GARAGE_STORAGE_KEY,
  activeGarageOf,
  compositionOfBlueprints,
  defaultSlotConfigs,
  findMatchingSlotId,
  garageLineup,
  garageSlotToBlueprint,
  garageSummaryText,
  loadGarages,
  makeDefaultPreset,
  pickInitialGarageSlotId,
  reorderLineupForStart,
  rememberGarageSlotId,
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

  it('首次进入车位随机选择，之后长期记忆上次选中的车位', () => {
    const storage = new MemoryStorage();
    const first = pickInitialGarageSlotId(storage);
    assert.ok(GARAGE_SLOTS.some((slot) => slot.id === first));
    assert.equal(storage.getItem(GARAGE_SELECTED_SLOT_STORAGE_KEY), first);
    assert.equal(pickInitialGarageSlotId(storage), first);

    rememberGarageSlotId('heavy-1', storage);
    assert.equal(pickInitialGarageSlotId(storage), 'heavy-1');
    rememberGarageSlotId('not-a-slot', storage);
    assert.equal(pickInitialGarageSlotId(storage), 'heavy-1');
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
    assert.equal(Object.keys(garage.slots).length, GARAGE_SLOTS.length);
  });
});

describe('车库数据模型 · 整车库转换', () => {
  it('车库按顺序转换为 6 台合规蓝图，编成为 3 轻/装甲 + 2 中 + 1 重', () => {
    const garage = makeDefaultPreset();
    const lineup = garageLineup(garage);
    assert.equal(lineup.length, 6);
    assert.deepEqual(compositionOfBlueprints(lineup), { light: 3, medium: 2, heavy: 1 });
    for (let index = 0; index < lineup.length; index += 1) {
      const blueprint = lineup[index]!;
      const assembled = assembleUnit(blueprint);
      const issueText = assembled.issues.map((issue) => issue.message).join(' / ');
      assert.equal(assembled.compatible, true, `第 ${index + 1} 台蓝图不合规：${issueText}`);
      assert.equal(blueprint.profile, defaultSlotConfigs()[GARAGE_SLOTS[index]!.id].chassis);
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

  it('菜单配装查询仍能命中对应车位', () => {
    const garage = makeDefaultPreset();
    assert.equal(findMatchingSlotId(garage, {}), 'medium-1');
    assert.equal(
      findMatchingSlotId(garage, { chassis: 'heavy-tank', weapon: 'heavy-cannon', detector: 'radar' }),
      'heavy-1',
    );
  });

  it('选择首台坦克后重排队列：选中车排第 1，其余保持原顺序', () => {
    const lineup = garageLineup(makeDefaultPreset());
    const reordered = reorderLineupForStart(lineup, 4);
    assert.equal(reordered.length, 6);
    assert.equal(reordered[0], lineup[4]);
    assert.deepEqual(
      reordered.slice(1).map((blueprint) => blueprint.id),
      [lineup[0], lineup[1], lineup[2], lineup[3], lineup[5]].map((blueprint) => blueprint.id),
    );
    assert.equal(reorderLineupForStart(lineup, 99)[0], lineup[5]);
    assert.equal(reorderLineupForStart(lineup, -1)[0], lineup[0]);
  });

  it('GameSim 玩家阵亡后会按车库顺序补下一辆，耗尽后不再补车', () => {
    const lineup = garageLineup(makeDefaultPreset());
    const sim = new GameSim({
      map: buildMapByBiome('plains'),
      playerBlueprint: lineup[0]!,
      playerGarage: lineup,
      enemyBlueprint: lineup[0]!,
    });
    assert.equal(sim.player.blueprint.id, lineup[0]!.id);
    assert.equal(sim.playerGarageActiveIndex, 0);

    sim.player.alive = false;
    sim.player.respawnAt = 0;
    sim.step({
      dt: 1 / 60,
      chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
      mouseAim: null,
      fireHeld: false,
    });
    const chooseEvent = sim.drainEvents().find((event) => event.type === 'garageChoiceRequired');
    assert.ok(chooseEvent);
    assert.equal(chooseEvent.available.length, 5);
    assert.equal(sim.player.blueprint.id, lineup[0]!.id);
    assert.equal(sim.playerGarageActiveIndex, 0);

    sim.choosePlayerGarageTank(1);
    assert.equal(sim.player.blueprint.id, lineup[2]!.id);
    assert.equal(sim.playerGarageActiveIndex, 1);

    const shortLineup = lineup.slice(0, 2);
    const exhausted = new GameSim({
      map: buildMapByBiome('plains'),
      playerBlueprint: shortLineup[0]!,
      playerGarage: shortLineup,
      enemyBlueprint: shortLineup[0]!,
    });
    exhausted.player.alive = false;
    exhausted.player.respawnAt = 0;
    exhausted.step({
      dt: 1 / 60,
      chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
      mouseAim: null,
      fireHeld: false,
    });
    assert.ok(exhausted.drainEvents().some((event) => event.type === 'garageChoiceRequired'));
    exhausted.choosePlayerGarageTank(0);
    assert.equal(exhausted.playerGarageActiveIndex, 1);
    exhausted.player.alive = false;
    exhausted.player.respawnAt = 0;
    exhausted.step({
      dt: 1 / 60,
      chassisIntent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
      mouseAim: null,
      fireHeld: false,
    });
    assert.equal(exhausted.player.alive, false);
    assert.equal(exhausted.playerGarageActiveIndex, 1);
    assert.equal(exhausted.drainEvents().some((event) => event.type === 'garageChoiceRequired'), false);
  });
});

describe('战斗车库锁定 · 整车库快照与生命周期', () => {
  it('每场战斗锁定完整 6 台车库，规则要求确认即锁定', () => {
    assert.equal(GARAGE_BATTLE_RULES.tanksPerGarage, 6);
    assert.equal(GARAGE_BATTLE_RULES.lightOrArmorSlots, 3);
    assert.equal(GARAGE_BATTLE_RULES.mediumSlots, 2);
    assert.equal(GARAGE_BATTLE_RULES.heavySlots, 1);
    assert.equal(GARAGE_BATTLE_RULES.deployOneAtATime, true);
    assert.equal(GARAGE_BATTLE_RULES.reinforceDelaySeconds, 4);
    assert.equal(GARAGE_BATTLE_RULES.lockOnConfirm, true);
    assert.equal(GARAGE_BATTLE_RULES.unlockAfterBattle, true);

    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'battle-a', 1700000000000);
    assert.equal(lock.version, 2);
    assert.equal(lock.battleId, 'battle-a');
    assert.equal(lock.lineup.length, 6);
    assert.deepEqual(lock.composition, { light: 3, medium: 2, heavy: 1 });
    assert.equal(lock.lineup[3]?.slots[0]?.weaponId, 'standard-cannon');
    for (const blueprint of lock.lineup) assert.equal(assembleUnit(blueprint).compatible, true);
  });

  it('锁定快照与车库数据隔离：确认后修改车库不影响本场 6 台编成', () => {
    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'battle-immutable');
    garage.slots['medium-1'] = {
      chassis: 'medium-tank',
      weapon: 'machine-gun',
      secondaryWeapon: null,
      detector: 'infrared',
    };
    assert.equal(lock.lineup[3]?.slots[0]?.weaponId, 'standard-cannon');
    assert.equal(lock.lineup[3]?.detector?.kind, 'radar');
  });

  it('非法战斗 ID / 缺失车位 / 错误编成拒绝锁定', () => {
    const garage = makeDefaultPreset();
    assert.throws(() => createBattleGarageLock(garage, '   '), /战斗会话 ID 不能为空/);
    delete garage.slots['medium-1'];
    assert.throws(() => createBattleGarageLock(garage, 'battle-missing'), /缺少中型位 1配置/);

    const wrongComposition = makeDefaultPreset();
    wrongComposition.slots['light-1'] = {
      chassis: 'medium-tank',
      weapon: 'standard-cannon',
      secondaryWeapon: 'machine-gun',
      detector: 'radar',
    };
    assert.throws(() => createBattleGarageLock(wrongComposition, 'battle-composition'), /3 轻\/装甲 \+ 2 中 \+ 1 重/);
  });

  it('序列化往返保持整车库快照，脏数据全部拒绝', () => {
    const garage = makeDefaultPreset();
    const lock = createBattleGarageLock(garage, 'battle-parse', 42);
    const parsed = parseBattleGarageLock(serializeBattleGarageLock(lock));
    assert.deepEqual(parsed, lock);

    assert.equal(parseBattleGarageLock(null), null);
    assert.equal(parseBattleGarageLock('{broken'), null);
    assert.equal(sanitizeBattleGarageLock(null), null);
    assert.equal(sanitizeBattleGarageLock({}), null);
    assert.equal(sanitizeBattleGarageLock({ ...lock, version: 1 }), null);
    assert.equal(sanitizeBattleGarageLock({ ...lock, lineup: lock.lineup.slice(0, 5) }), null);
    assert.equal(sanitizeBattleGarageLock({ ...lock, lineup: [] }), null);
  });

  it('sessionStorage 生命周期：同场可恢复、异场不可复用、可主动清除', () => {
    const storage = new MemoryStorage();
    const garage = makeDefaultPreset();
    const lockA = createBattleGarageLock(garage, 'battle-1');
    writeBattleGarageLock(lockA, storage);
    assert.equal(storage.getItem(BATTLE_GARAGE_LOCK_STORAGE_KEY) !== null, true);
    assert.deepEqual(readBattleGarageLock('battle-1', storage), lockA);
    assert.equal(readBattleGarageLock('battle-2', storage), null);

    const lockB = createBattleGarageLock(makeDefaultPreset(), 'battle-2');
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

describe('战斗入口 · 车库选择与补车接入', () => {
  it('beta.html 提供车库选择遮罩和本场车库徽标', () => {
    const html = fs.readFileSync(path.join(PROJECT_ROOT, 'beta.html'), 'utf8');
    assert.match(html, /id="garage-select-overlay"/);
    assert.match(html, /id="beta-garage-chip"/);
  });

  it('beta 入口在进入战场前选定车库，进战场后选择首台坦克', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/beta/main.ts'), 'utf8');
    assert.match(source, /readBattleGarageLock/);
    assert.match(source, /createBattleGarageLock\(battleGarage, battleId\)/);
    assert.match(source, /showGarageSelect/);
    assert.match(source, /garage: battleGarage/);
    assert.match(source, /countdownSeconds: 10/);
    assert.match(source, /onStart: \(lock, startIndex\)/);
    assert.match(source, /playerGarage: \[\.\.\.lineup\]/);
    assert.match(source, /launchSingleBattle\(null, garageLineup\(battleGarage\)\)/);
    assert.match(source, /applyGarageSelection\(\[\.\.\.lock\.lineup\], startIndex\)/);
    const menuSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/menuUi/main.ts'), 'utf8');
    assert.match(menuSource, /params\.set\('garage', activeGarageId\)/);
  });

  it('GameSim 接收 playerGarage 并在阵亡后按顺序补车', () => {
    const simSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/sim.ts'), 'utf8');
    assert.match(simSource, /playerGarageLineup/);
    assert.match(simSource, /playerGarageIndex \+ 1/);
    assert.match(simSource, /garageIndex: start/);
    assert.match(simSource, /type: 'garageChoiceRequired'/);
    const appSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/GameApp.ts'), 'utf8');
    assert.match(appSource, /playerGarage\?: UnitBlueprint\[\]/);
    assert.match(appSource, /playerGarage: this\.playerGarage/);
  });

  it('主菜单每次进入战斗都生成新的 battle 会话 ID，并记住上次选中的车位', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/menuUi/main.ts'), 'utf8');
    assert.match(source, /params\.set\('battle'/);
    assert.match(source, /pickInitialGarageSlotId\(\)/);
    assert.match(source, /rememberGarageSlotId\(slotId\)/);
  });
});