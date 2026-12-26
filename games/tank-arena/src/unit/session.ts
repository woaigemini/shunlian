/**
 * 调试参数记忆（纯逻辑，无 DOM / localStorage 直接依赖，可在 Node 中完整测试）
 *
 * 两层记忆优先级：
 * 1. 本地浏览器记忆（localStorage 中的最后调试状态，每次改动即写）；
 * 2. 代码默认记忆（src/unit/savedDebugDefaults.ts，由「写入代码默认参数」按钮写入）；
 * 3. 内置出厂草稿。
 *
 * 机库关联 id 校验：若记忆的 editingId 对应的单位已不在机库中，则降级为 null，
 * 避免下次点击“保存”时误覆盖或引用不存在的单位。
 */

import { parseUnitBlueprint } from './assembly';
import type { UnitBlueprint } from './types';

export interface DebugSessionState {
  blueprint: UnitBlueprint;
  targetArmorThickness: number;
  editingId: string | null;
}

export interface CodeDebugMemoryFile {
  savedAt: string;
  playground: DebugSessionState;
}

function isFiniteNonNeg(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

/** 序列化浏览器本地调试状态 */
export function serializeLocalSession(state: DebugSessionState): string {
  return JSON.stringify({
    kind: 'unit-playground-session',
    version: 1,
    blueprint: state.blueprint,
    targetArmorThickness: state.targetArmorThickness,
    editingId: state.editingId,
  });
}

/**
 * 解析本地缓存字符串：
 * - 支持新版带 kind 的会话包装格式；
 * - 向后兼容旧版直接存 UnitBlueprint 的草稿格式；
 * 解析失败或蓝图非法时返回 null。
 */
export function parseLocalSession(raw: string | null, defaultTargetArmor = 90): DebugSessionState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const r = parsed as Record<string, unknown>;

    const bpRaw = r.kind === 'unit-playground-session' ? r.blueprint : r;
    const blueprint = parseUnitBlueprint(bpRaw);
    const targetArmorThickness =
      r.kind === 'unit-playground-session'
        ? isFiniteNonNeg(r.targetArmorThickness, defaultTargetArmor)
        : defaultTargetArmor;
    const editingId =
      r.kind === 'unit-playground-session' && typeof r.editingId === 'string'
        ? r.editingId
        : null;

    return { blueprint, targetArmorThickness, editingId };
  } catch {
    return null;
  }
}

/** 清洗会话引用：确保关联机库 id 确实存在，不存在则置 null */
export function sanitizeDebugSession(
  state: DebugSessionState,
  unitExists: (id: string) => boolean,
): DebugSessionState {
  return {
    blueprint: parseUnitBlueprint(JSON.parse(JSON.stringify(state.blueprint))),
    targetArmorThickness: isFiniteNonNeg(state.targetArmorThickness, 90),
    editingId: state.editingId !== null && unitExists(state.editingId) ? state.editingId : null,
  };
}

/** 按“本地最后调试 > 代码默认文件 > 出厂默认”优先级决定初始调试状态 */
export function resolveInitialSession(options: {
  localRaw: string | null;
  codeMemory: CodeDebugMemoryFile | null;
  unitExists: (id: string) => boolean;
  fallback: DebugSessionState;
}): { session: DebugSessionState; source: 'local' | 'code' | 'default' } {
  const local = parseLocalSession(options.localRaw);
  if (local) {
    return { session: sanitizeDebugSession(local, options.unitExists), source: 'local' };
  }

  const code = options.codeMemory?.playground;
  if (code) {
    try {
      return {
        session: sanitizeDebugSession(code, options.unitExists),
        source: 'code',
      };
    } catch {
      // 代码默认文件若损坏则回退出厂默认
    }
  }

  return {
    session: sanitizeDebugSession(options.fallback, options.unitExists),
    source: 'default',
  };
}
