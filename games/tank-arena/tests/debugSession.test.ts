/**
 * 调试参数记忆自动化测试（纯逻辑，无浏览器依赖）
 *
 * 验证：
 * 1. 本地缓存优先于代码默认文件，代码默认文件优先于出厂默认；
 * 2. 本地缓存损坏或格式旧（直接存蓝图）时安全兼容与回退；
 * 3. 靶车防御档位、关联机库 id 一并记忆，失效 id 自动降级为 null；
 * 4. 项目内真实代码默认文件 src/unit/savedDebugDefaults.ts 可直接被解析组装。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  assembleUnit,
  createDefaultUnitBlueprint,
  parseLocalSession,
  resolveInitialSession,
  serializeLocalSession,
  type CodeDebugMemoryFile,
  type DebugSessionState,
} from '../src/unit/index';
import { CODE_DEBUG_MEMORY } from '../src/unit/savedDebugDefaults';

function makeSession(targetArmor = 120, name = '我的调试车'): DebugSessionState {
  const bp = createDefaultUnitBlueprint('light-tank', name);
  bp.coreSpec = 0.373329;
  bp.armorThickness = 110;
  return { blueprint: bp, targetArmorThickness: targetArmor, editingId: null };
}

describe('调试参数记忆：序列化与优先级', () => {
  it('本地会话序列化后完整还原（蓝图 + 靶甲厚度 + 关联机库 id）', () => {
    const s = makeSession(120, '夜莺二号');
    s.editingId = 'saved-unit-1';
    const raw = serializeLocalSession(s);
    const back = parseLocalSession(raw);
    assert(back);
    assert.equal(back.blueprint.name, '夜莺二号');
    assert.equal(back.blueprint.armorThickness, 110);
    assert.equal(back.targetArmorThickness, 120);
    assert.equal(back.editingId, 'saved-unit-1');
  });

  it('兼容旧版直接存 UnitBlueprint 的本地草稿格式', () => {
    const bp = createDefaultUnitBlueprint('heavy-tank', '旧格式草稿');
    const raw = JSON.stringify(bp);
    const parsed = parseLocalSession(raw, 90);
    assert(parsed);
    assert.equal(parsed.blueprint.name, '旧格式草稿');
    assert.equal(parsed.blueprint.profile, 'heavy-tank');
    assert.equal(parsed.targetArmorThickness, 90);
    assert.equal(parsed.editingId, null);
  });

  it('本地存在最后调试记录时优先用本地，而不是代码默认', () => {
    const local = makeSession(60, '本地最后参数');
    const codeBp = createDefaultUnitBlueprint('armored-car', '代码默认参数');
    const codeMem: CodeDebugMemoryFile = {
      savedAt: '2026-12-25T00:00:00Z',
      playground: { blueprint: codeBp, targetArmorThickness: 40, editingId: null },
    };
    const res = resolveInitialSession({
      localRaw: serializeLocalSession(local),
      codeMemory: codeMem,
      unitExists: () => false,
      fallback: makeSession(),
    });
    assert.equal(res.source, 'local');
    assert.equal(res.session.blueprint.name, '本地最后参数');
    assert.equal(res.session.targetArmorThickness, 60);
  });

  it('本地缓存为空或损坏 JSON 时回退到代码默认文件', () => {
    const codeBp = createDefaultUnitBlueprint('medium-tank', '代码记忆的中坦');
    codeBp.armorThickness = 120;
    const codeMem: CodeDebugMemoryFile = {
      savedAt: '2026-12-25T00:00:00Z',
      playground: { blueprint: codeBp, targetArmorThickness: 270, editingId: null },
    };

    for (const badLocal of [null, '{broken', 'null', '[]']) {
      const res = resolveInitialSession({
        localRaw: badLocal,
        codeMemory: codeMem,
        unitExists: () => true,
        fallback: makeSession(),
      });
      assert.equal(res.source, 'code');
      assert.equal(res.session.blueprint.name, '代码记忆的中坦');
      assert.equal(res.session.blueprint.armorThickness, 120);
      assert.equal(res.session.targetArmorThickness, 270);
      // 组装出来也是合法完整单位
      assert(assembleUnit(res.session.blueprint).compatible);
    }
  });

  it('本地与代码都缺失时回退出厂默认，不抛错', () => {
    const fallback = makeSession(90, '出厂草稿');
    const res = resolveInitialSession({
      localRaw: '{oops',
      codeMemory: null,
      unitExists: () => false,
      fallback,
    });
    assert.equal(res.source, 'default');
    assert.equal(res.session.blueprint.name, '出厂草稿');
  });

  it('记忆的机库 editingId 若已被删除则自动置 null，避免保存时误引用', () => {
    const s = makeSession(120, '关联已删单位');
    s.editingId = 'deleted-unit-id';
    const res = resolveInitialSession({
      localRaw: serializeLocalSession(s),
      codeMemory: null,
      unitExists: (id) => id === 'other-existing-unit',
      fallback: makeSession(),
    });
    assert.equal(res.session.editingId, null);

    const s2: DebugSessionState = { ...s, editingId: 'other-existing-unit' };
    const res2 = resolveInitialSession({
      localRaw: serializeLocalSession(s2),
      codeMemory: null,
      unitExists: (id) => id === 'other-existing-unit',
      fallback: makeSession(),
    });
    assert.equal(res2.session.editingId, 'other-existing-unit');
  });
});

describe('真实代码默认文件 savedDebugDefaults.ts 可用性', () => {
  it('CODE_DEBUG_MEMORY 非空且通过蓝图解析与完整组装', () => {
    assert(CODE_DEBUG_MEMORY !== null, '代码默认文件应有初始参数（抓取用户最后的调试参数）');
    const resolved = resolveInitialSession({
      localRaw: null,
      codeMemory: CODE_DEBUG_MEMORY,
      unitExists: () => true,
      fallback: makeSession(),
    });
    assert.equal(resolved.source, 'code');
    assert(Number.isFinite(resolved.session.targetArmorThickness));
    const unit = assembleUnit(resolved.session.blueprint);
    assert(Number.isFinite(unit.summary.totalCombatWeight));
    assert(unit.summary.totalCombatWeight > 0);
  });
});
