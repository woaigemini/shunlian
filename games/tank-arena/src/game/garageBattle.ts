/**
 * 战斗车库选择与锁定机制
 *
 * 【规则】
 * - 每场战斗开始前，玩家从当前出战车库的 6 台坦克中选择 1 台驾驶
 *   （GARAGE_BATTLE_RULES.pickPerBattle = 1）；
 * - 确认选择后立即生成本场「车库锁定快照」：战斗中不可换车、不可再打开选择界面；
 * - 每场战斗使用独立的 battleId；同一次战斗（含刷新页面）沿用锁定快照，
 *   下一场重新选择；
 * - 锁定快照只保存在 sessionStorage，只对当前标签页的当前战斗生效。
 *
 * 【边界】
 * - 纯数据 + 纯函数，不依赖 DOM / Canvas / Audio，可在 Node 测试中直接导入；
 * - 只负责选择结果与锁定快照，不负责绘制选择界面（UI 见 src/game/garageSelect.ts）。
 */

import { GARAGE_SLOTS, garageSlotToBlueprint, type GaragePreset } from '../garage/garageModel';
import { assembleUnit, normalizeUnitBlueprint } from '../unit';
import type { UnitBlueprint } from '../unit/types';

/** 本机制的可调参数（注册进 src/game/mechanics.ts 的 MECHANIC_REGISTRY） */
export const GARAGE_BATTLE_RULES = Object.freeze({
  /** 每场战斗只能选择 1 台坦克出战 */
  pickPerBattle: 1,
  /** 确认选择后立即锁定，战斗中禁止换车 */
  lockOnConfirm: true,
  /** 战斗结束（返回菜单 / 开始下一场）后自动解锁 */
  unlockAfterBattle: true,
  /** 同时最多保留的锁定快照数量（按战斗隔离） */
  maxLockedBattleGarages: 1,
});

/** 本场战斗车库锁定快照（sessionStorage 存储值） */
export interface BattleGarageLock {
  readonly version: 1;
  /** 战斗会话 ID：从菜单每次进入战斗时生成，刷新页面保持不变 */
  readonly battleId: string;
  readonly garageId: string;
  readonly garageName: string;
  readonly slotId: string;
  readonly slotLabel: string;
  /** 出战坦克完整蓝图快照：之后车库被编辑也不影响本场 */
  readonly blueprint: UnitBlueprint;
  readonly lockedAt: number;
}

export const BATTLE_GARAGE_LOCK_STORAGE_KEY = 'tank-battle-garage-lock-v1';

/** 仅依赖 sessionStorage 的最小接口，方便 Node 测试注入假存储 */
export interface BattleGarageLockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultBattleStorage(): BattleGarageLockStorage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function cloneBlueprint(blueprint: UnitBlueprint): UnitBlueprint {
  return JSON.parse(JSON.stringify(blueprint)) as UnitBlueprint;
}

/**
 * 生成某场战斗的车库锁定快照。
 * 会校验车位存在、蓝图合规；不合法时抛出带中文原因的错误，由选择界面展示。
 */
export function createBattleGarageLock(
  garage: GaragePreset,
  slotId: string,
  battleId: string,
  lockedAt = Date.now(),
): BattleGarageLock {
  const cleanBattleId = battleId.trim();
  if (!cleanBattleId) throw new Error('战斗会话 ID 不能为空');

  const slot = GARAGE_SLOTS.find((item) => item.id === slotId);
  if (!slot) throw new Error(`未知车库车位：${slotId}`);
  const config = garage.slots[slot.id];
  if (!config) throw new Error(`车库「${garage.name}」缺少${slot.label}配置`);

  const blueprint = garageSlotToBlueprint(garage, slot.id);
  const assembled = assembleUnit(blueprint);
  if (!assembled.compatible) {
    const firstError = assembled.issues.find((issue) => issue.level === 'error');
    throw new Error(`出战坦克配装不合规：${firstError?.message ?? '存在违规项'}`);
  }

  return {
    version: 1,
    battleId: cleanBattleId,
    garageId: garage.id,
    garageName: garage.name,
    slotId: slot.id,
    slotLabel: slot.label,
    blueprint: cloneBlueprint(blueprint),
    lockedAt,
  };
}

/** 判断任意值是否为本场有效锁定快照 */
export function sanitizeBattleGarageLock(raw: unknown): BattleGarageLock | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.version !== 1) return null;
  if (typeof rec.battleId !== 'string' || rec.battleId.trim().length === 0) return null;
  if (typeof rec.garageId !== 'string' || typeof rec.garageName !== 'string') return null;
  if (typeof rec.slotId !== 'string' || typeof rec.slotLabel !== 'string') return null;
  if (!rec.blueprint || typeof rec.blueprint !== 'object') return null;

  try {
    const blueprint = normalizeUnitBlueprint(cloneBlueprint(rec.blueprint as UnitBlueprint));
    const assembled = assembleUnit(blueprint);
    if (!assembled.compatible) return null;
    const lockedAt = typeof rec.lockedAt === 'number' && Number.isFinite(rec.lockedAt) ? rec.lockedAt : Date.now();
    return {
      version: 1,
      battleId: rec.battleId,
      garageId: rec.garageId,
      garageName: rec.garageName,
      slotId: rec.slotId,
      slotLabel: rec.slotLabel,
      blueprint,
      lockedAt,
    };
  } catch {
    return null;
  }
}

export function serializeBattleGarageLock(lock: BattleGarageLock): string {
  return JSON.stringify(lock);
}

export function parseBattleGarageLock(raw: string | null): BattleGarageLock | null {
  if (!raw) return null;
  try {
    return sanitizeBattleGarageLock(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** 快照是否属于指定战斗 */
export function isLockForBattle(lock: BattleGarageLock, battleId: string): boolean {
  return lock.battleId === battleId;
}

/** 读取当前标签页中指定战斗的锁定快照；不存在 / 已过期 / 已损坏均返回 null */
export function readBattleGarageLock(
  battleId: string,
  storage: BattleGarageLockStorage | null = defaultBattleStorage(),
): BattleGarageLock | null {
  if (!storage) return null;
  try {
    const lock = parseBattleGarageLock(storage.getItem(BATTLE_GARAGE_LOCK_STORAGE_KEY));
    return lock && isLockForBattle(lock, battleId) ? lock : null;
  } catch {
    return null;
  }
}

/** 写入锁定快照（每次覆盖上一场） */
export function writeBattleGarageLock(
  lock: BattleGarageLock,
  storage: BattleGarageLockStorage | null = defaultBattleStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(BATTLE_GARAGE_LOCK_STORAGE_KEY, serializeBattleGarageLock(lock));
  } catch {
    // 存储不可用时仅保留内存中的战斗状态
  }
}

/** 清除锁定快照（战斗结束 / 主动放弃本场时调用） */
export function clearBattleGarageLock(storage: BattleGarageLockStorage | null = defaultBattleStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(BATTLE_GARAGE_LOCK_STORAGE_KEY);
  } catch {
    // 忽略存储错误
  }
}