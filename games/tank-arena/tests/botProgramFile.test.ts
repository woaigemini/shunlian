/**
 * 人机对战 · 作战程序文件协议（TA-TACTIC/1）测试：
 * - 合法文件可解析、序列化、模板可往返；
 * - 协议头 / 未知字段 / 必填字段 / 枚举 / 数值范围 / ID 规则全部严格校验；
 * - File 接口只接受 .json 且限制大小；
 * - 本地存储中的损坏记录会被丢弃，超限会拒绝保存；
 * - 通过协议校验的程序可注册并真实用于 GameSim 人机对战阵容。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  TACTIC_PROGRAM_MAX_BYTES,
  TacticProgramFileError,
  createTacticProgramTemplate,
  parseTacticProgram,
  readTacticProgramFile,
  serializeTacticProgram,
  type TacticProgramErrorCode,
} from '../src/game/bot/programFile';
import {
  MAX_CUSTOM_TACTICS,
  CUSTOM_TACTIC_STORAGE_KEY,
  TacticProgramStoreError,
  loadCustomTacticPrograms,
  registerStoredCustomTactics,
  saveCustomTacticProgram,
  type TacticProgramStorage,
} from '../src/game/bot/customStore';
import {
  botTacticById,
  findBotTactic,
  registerBotTactic,
  unregisterBotTactic,
  type BotTacticDef,
} from '../src/game/bot/tactics';
import { GameSim } from '../src/game/sim';
import { createDefaultUnitBlueprint } from '../src/unit';
import type { MapState } from '../src/mapModel';

const VALID_PROGRAM = {
  protocol: 'tank-arena-tactic',
  version: 1,
  id: 'custom-flank-test',
  name: '测试侧翼',
  description: '测试用作战程序：沿侧翼推进并保持距离。',
  targetPriority: 'nearest',
  focusFire: false,
  basePriority: 'after-tanks',
  movement: 'flank',
  orbit: true,
  engageRangeFactor: 0.9,
} as const;

function programJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...VALID_PROGRAM, ...overrides });
}

function expectError(source: string, code: TacticProgramErrorCode): void {
  assert.throws(
    () => parseTacticProgram(source),
    (error: unknown) => error instanceof TacticProgramFileError && error.code === code,
  );
}

function makeArena(): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: 'tactic-program-arena',
    name: 'tactic program arena',
    biome: 'plains',
    width: 64,
    height: 40,
    baseVisionRadius: 24,
    terrains: [],
    walls: [],
    landmarks: [],
    player: { x: 12, y: 20 },
    enemy: { x: 52, y: 20 },
  } as MapState;
}

class MemoryStorage implements TacticProgramStorage {
  private readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function storedDefinition(index: number): BotTacticDef {
  return parseTacticProgram(
    programJson({
      id: `custom-store-${index}`,
      name: `存储测试${index}`,
      description: `本地存储测试程序 ${index}`,
    }),
  ).definition;
}

describe('TA-TACTIC/1 · 作战程序文件解析', () => {
  it('合法文件完整保留字段，并返回冻结的定义', () => {
    const source = programJson({ defendRadius: 8, charge: true, starFocus: false });
    const result = parseTacticProgram(source);
    const def = result.definition;
    assert.equal(result.source, source);
    assert.equal(def.id, 'custom-flank-test');
    assert.equal(def.name, '测试侧翼');
    assert.equal(def.movement, 'flank');
    assert.equal(def.engageRangeFactor, 0.9);
    assert.equal(def.defendRadius, 8);
    assert.equal(def.charge, true);
    assert.equal(def.starFocus, false);
    assert.ok(Object.isFrozen(def));
  });

  it('兼容 BOM 与前后空白，模板文件自身符合协议', () => {
    const withBom = `\uFEFF\n${programJson()}\n`;
    assert.equal(parseTacticProgram(withBom).definition.id, 'custom-flank-test');
    const template = createTacticProgramTemplate();
    const parsed = parseTacticProgram(template);
    assert.equal(parsed.definition.id, 'custom-my-tactic');
    assert.equal(parseTacticProgram(serializeTacticProgram(parsed.definition)).definition.id, 'custom-my-tactic');
  });

  it('拒绝空文件、超限文件与非法 JSON', () => {
    expectError('', 'empty-file');
    expectError('   \n\t', 'empty-file');
    expectError('x'.repeat(TACTIC_PROGRAM_MAX_BYTES + 1), 'file-too-large');
    expectError('{ "protocol": ', 'invalid-json');
  });

  it('拒绝非对象根节点', () => {
    for (const raw of ['[]', '"text"', 'null', '42', 'true']) {
      expectError(raw, 'invalid-root');
    }
  });

  it('协议标识与版本必须精确匹配', () => {
    expectError(programJson({ protocol: 'other-protocol' }), 'protocol-mismatch');
    expectError(programJson({ protocol: undefined }), 'protocol-mismatch');
    expectError(programJson({ version: 2 }), 'version-mismatch');
    expectError(programJson({ version: '1' }), 'version-mismatch');
    expectError(programJson({ version: undefined }), 'version-mismatch');
  });

  it('拒绝未知字段（包括试图注入数值 / 原型相关字段）', () => {
    expectError(programJson({ weaponDamage: 9999 }), 'unknown-field');
    expectError(programJson({ script: 'alert(1)' }), 'unknown-field');
    expectError('{"protocol":"tank-arena-tactic","version":1,"__proto__":{}}', 'unknown-field');
  });

  it('缺少任一必填字段都会被拒绝', () => {
    for (const field of [
      'protocol',
      'version',
      'id',
      'name',
      'description',
      'targetPriority',
      'focusFire',
      'basePriority',
      'movement',
      'orbit',
      'engageRangeFactor',
    ]) {
      const source = programJson({ [field]: undefined });
      const expected: TacticProgramErrorCode =
        field === 'protocol' ? 'protocol-mismatch' : field === 'version' ? 'version-mismatch' : 'missing-field';
      expectError(source, expected);
    }
  });

  it('ID 必须符合 custom- 规则，不得与内置程序冲突', () => {
    for (const id of ['balanced', 'rush-base', 'custom-', 'custom-Bad', 'custom-bad-', 'custom bad']) {
      expectError(programJson({ id }), 'invalid-field');
    }
    assert.equal(parseTacticProgram(programJson({ id: 'custom-a' })).definition.id, 'custom-a');
  });

  it('文本字段有长度与控制字符限制', () => {
    expectError(programJson({ name: '   ' }), 'invalid-field');
    expectError(programJson({ name: '战'.repeat(25) }), 'invalid-field');
    expectError(programJson({ description: '字'.repeat(161) }), 'invalid-field');
    expectError(programJson({ description: '非法\u0001字符' }), 'invalid-field');
  });

  it('枚举与布尔字段严格校验', () => {
    expectError(programJson({ targetPriority: 'farthest' }), 'invalid-field');
    expectError(programJson({ focusFire: 1 }), 'invalid-field');
    expectError(programJson({ basePriority: 'later' }), 'invalid-field');
    expectError(programJson({ movement: 'teleport' }), 'invalid-field');
    expectError(programJson({ orbit: 'yes' }), 'invalid-field');
    expectError(programJson({ charge: 'true' }), 'invalid-field');
    expectError(programJson({ starFocus: null }), 'invalid-field');
  });

  it('数值字段有范围与整数约束', () => {
    expectError(programJson({ engageRangeFactor: 0.29 }), 'invalid-field');
    expectError(programJson({ engageRangeFactor: 1.21 }), 'invalid-field');
    expectError(programJson({ engageRangeFactor: '0.8' }), 'invalid-field');
    expectError(programJson({ engageRangeFactor: null }), 'invalid-field');
    expectError(programJson({ defendRadius: 3 }), 'invalid-field');
    expectError(programJson({ defendRadius: 25 }), 'invalid-field');
    expectError(programJson({ defendRadius: 10.5 }), 'invalid-field');
    expectError(programJson({ defendRadius: '10' }), 'invalid-field');
  });

  it('可选字段可单独出现，缺省时解析成功', () => {
    const base = parseTacticProgram(programJson()).definition;
    assert.equal(base.defendRadius, undefined);
    assert.equal(base.charge, undefined);
    assert.equal(base.starFocus, undefined);
    assert.equal(parseTacticProgram(programJson({ defendRadius: 4 })).definition.defendRadius, 4);
    assert.equal(parseTacticProgram(programJson({ charge: false })).definition.charge, false);
    assert.equal(parseTacticProgram(programJson({ starFocus: true })).definition.starFocus, true);
  });

  it('文件读取接口只接受 .json 并限制大小', async () => {
    const source = programJson();
    const ok = new File([source], 'my-tactic.json', { type: 'application/json' });
    const result = await readTacticProgramFile(ok);
    assert.equal(result.definition.id, 'custom-flank-test');

    await assert.rejects(
      readTacticProgramFile(new File([source], 'my-tactic.txt')),
      (error: unknown) => error instanceof TacticProgramFileError && error.code === 'file-type',
    );
    await assert.rejects(
      readTacticProgramFile(new File(['x'.repeat(TACTIC_PROGRAM_MAX_BYTES + 1)], 'big.json')),
      (error: unknown) => error instanceof TacticProgramFileError && error.code === 'file-too-large',
    );
  });
});

describe('TA-TACTIC/1 · 自定义程序注册与实战接入', () => {
  it('注册后可按 ID 查找并作为人机敌方作战程序进入 GameSim', () => {
    const definition = parseTacticProgram(
      programJson({ id: 'custom-sim-defend', name: '测试守家', description: '测试用守家程序，停留在出生点。', movement: 'defend' }),
    ).definition;
    registerBotTactic(definition);
    try {
      assert.equal(findBotTactic('custom-sim-defend')?.movement, 'defend');
      assert.equal(botTacticById('custom-sim-defend').id, 'custom-sim-defend');
      const sim = new GameSim({
        map: makeArena(),
        playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
        enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
        team: { enemies: 1, allies: 0, difficulty: 'normal', enemyTactics: ['custom-sim-defend'] },
      });
      assert.equal(sim.enemyUnit.bot?.tactic.id, 'custom-sim-defend');
      assert.equal(sim.enemyUnit.bot?.tactic.movement, 'defend');
    } finally {
      unregisterBotTactic('custom-sim-defend');
    }
  });

  it('拒绝与内置作战程序同 ID 的注册', () => {
    const definition = parseTacticProgram(programJson()).definition;
    assert.throws(() => registerBotTactic({ ...definition, id: 'balanced' }));
  });
});

describe('TA-TACTIC/1 · 本地程序存储', () => {
  it('保存 / 读取 / 同 ID 覆盖均按协议工作', () => {
    const storage = new MemoryStorage();
    saveCustomTacticProgram(storedDefinition(0), storage);
    saveCustomTacticProgram(storedDefinition(1), storage);
    assert.equal(loadCustomTacticPrograms(storage).programs.length, 2);

    const updated = parseTacticProgram(
      programJson({ id: 'custom-store-0', name: '更新后的程序', description: '同 ID 覆盖测试。' }),
    ).definition;
    saveCustomTacticProgram(updated, storage);
    const collection = loadCustomTacticPrograms(storage);
    assert.equal(collection.programs.length, 2);
    assert.equal(collection.programs.find((program) => program.id === 'custom-store-0')?.name, '更新后的程序');
  });

  it('超过上限时拒绝保存', () => {
    const storage = new MemoryStorage();
    for (let index = 0; index < MAX_CUSTOM_TACTICS; index += 1) {
      saveCustomTacticProgram(storedDefinition(index), storage);
    }
    assert.throws(
      () => saveCustomTacticProgram(storedDefinition(MAX_CUSTOM_TACTICS), storage),
      (error: unknown) => error instanceof TacticProgramStoreError && error.code === 'store-full',
    );
  });

  it('损坏 / 非协议 / 被篡改的记录会被丢弃', () => {
    const storage = new MemoryStorage();
    const valid = serializeTacticProgram(storedDefinition(0));
    storage.setItem(
      CUSTOM_TACTIC_STORAGE_KEY,
      JSON.stringify({
        protocol: 'tank-arena-tactic-store',
        version: 1,
        programs: [valid, '{"bad":', 42, programJson({ weaponDamage: 1, id: 'custom-tampered' })],
      }),
    );
    const collection = loadCustomTacticPrograms(storage);
    assert.equal(collection.programs.length, 1);
    assert.equal(collection.invalid, 3);
  });

  it('存储文件头损坏时按空列表处理', () => {
    const storage = new MemoryStorage();
    storage.setItem(CUSTOM_TACTIC_STORAGE_KEY, JSON.stringify({ protocol: 'wrong', version: 99, programs: [] }));
    assert.deepEqual(loadCustomTacticPrograms(storage), { programs: [], invalid: 1 });
  });

  it('registerStoredCustomTactics 会把有效程序注册到全局表', () => {
    const storage = new MemoryStorage();
    saveCustomTacticProgram(storedDefinition(7), storage);
    try {
      const registered = registerStoredCustomTactics(storage);
      assert.equal(registered.length, 1);
      assert.equal(findBotTactic('custom-store-7')?.name, '存储测试7');
    } finally {
      unregisterBotTactic('custom-store-7');
    }
  });
});