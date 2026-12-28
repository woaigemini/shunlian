/**
 * 战斗车库选择与锁定机制
 *
 * 【规则】
 * - 每场战斗前玩家选择 1 个完整车库（6 台：3 轻/装甲 + 2 中 + 1 重）；
 * - 确认后生成本场「车库锁定快照」，战斗按车库顺序一次上场 1 台，
 *   阵亡 4s 后补下一辆，直到 6 辆全部耗尽（即 balance-lab 的车库制规则）；
 * - 每场战斗使用独立的 battleId；同一次战斗（含刷新页面）沿用锁定快照，
 *   下一场重新选择；
 * - 锁定快照只保存在 sessionStorage，只对当前标签页的当前战斗生效。
 *
 * 【边界】
 * - 纯数据 + 纯函数，不依赖 DOM / Canvas / Audio，可在 Node 测试中直接导入；
 * - 只负责车库选择结果与锁定快照，不负责绘制选择界面（UI 见 src/game/garageSelect.ts）。
 */

import {
  GARAGE_SLOTS,
  compositionOfBlueprints,
  garageLineup,
  type GarageComposition,
  type GaragePreset,
} from '../garage/garageModel';
import { assembleUnit, normalizeUnitBlueprint } from '../unit';
import type { UnitBlueprint } from '../unit/types';

/** 本机制的可调参数（注册进 src/game/mechanics.ts 的 MECHANIC_REGISTRY） */
export const GARAGE_BATTLE_RULES = Object.freeze({
  /** 每个车库固定 6 台坦克 */
  tanksPerGarage: 6,
  /** 编成：3 轻 / 装甲 + 2 中 + 1 重 */
  lightOrArmorSlots: 3,
  mediumSlots: 2,
  heavySlots: 1,
  /** 一场战斗中每名玩家一次只上一辆，阵亡后按车库顺序补车 */
  deployOneAtATime: true,
  /** 补车延迟（秒），与 GameSim 的 RESPAWN_DELAY 同口径 */
  reinforceDelaySeconds: 4,
  /** 确认选择后立即锁定，战斗中禁止更换车库 */
  lockOnConfirm: true,
  /** 战斗结束（返回菜单 / 开始下一场）后自动解锁 */
  unlockAfterBattle: true,
  /** 同时最多保留的锁定快照数量（按战斗隔离） */
  maxLockedBattleGarages: 1,
});

/** 本场战斗车库锁定快照（sessionStorage 存储值） */
export interface BattleGarageLock {
  readonly version: 2;
  /** 战斗会话 ID：从菜单每次进入战斗时生成，刷新页面保持不变 */
  readonly battleId: string;
  readonly garageId: string;
  readonly garageName: string;
  /** 按出场顺序排列的 6 台完整蓝图（0–2 轻/装甲，3–4 中坦，5 重坦） */
  readonly lineup: readonly UnitBlueprint[];
  readonly composition: GarageComposition;
  readonly lockedAt: number;
}

export const BATTLE_GARAGE_LOCK_STORAGE_KEY = 'tank-battle-garage-lock-v2';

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

function isExpectedComposition(composition: GarageComposition): boolean {
  return (
    composition.light === GARAGE_BATTLE_RULES.lightOrArmorSlots &&
    composition.medium === GARAGE_BATTLE_RULES.mediumSlots &&
    composition.heavy === GARAGE_BATTLE_RULES.heavySlots
  );
}

/**
 * 生成某场战斗的车库锁定快照。
 * 会校验 6 个车位齐全、每台蓝图合规、编成严格为 3 轻/装甲 + 2 中 + 1 重。
 */
export function createBattleGarageLock(
  garage: GaragePreset,
  battleId: string,
  lockedAt = Date.now(),
): BattleGarageLock {
  const cleanBattleId = battleId.trim();
  if (!cleanBattleId) throw new Error('战斗会话 ID 不能为空');

  for (const slot of GARAGE_SLOTS) {
    if (!garage.slots[slot.id]) throw new Error(`车库「${garage.name}」缺少${slot.label}配置`);
  }

  const lineup = garageLineup(garage);
  if (lineup.length !== GARAGE_BATTLE_RULES.tanksPerGarage) {
    throw new Error(`车库「${garage.name}」必须包含 6 台坦克`);
  }
  for (let index = 0; index < lineup.length; index += 1) {
    const assembled = assembleUnit(lineup[index]!);
    if (!assembled.compatible) {
      const firstError = assembled.issues.find((issue) => issue.level === 'error');
      const slotLabel = GARAGE_SLOTS[index]?.label ?? `第 ${index + 1} 台`;
      throw new Error(`${slotLabel}配装不合规：${firstError?.message ?? '存在违规项'}`);
    }
  }
  const composition = compositionOfBlueprints(lineup);
  if (!isExpectedComposition(composition)) {
    throw new Error('车库编成必须为 3 轻/装甲 + 2 中 + 1 重');
  }

  return {
    version: 2,
    battleId: cleanBattleId,
    garageId: garage.id,
    garageName: garage.name,
    lineup: lineup.map((blueprint) => cloneBlueprint(blueprint)),
    composition,
    lockedAt,
  };
}

/** 判断任意值是否为本场有效锁定快照 */
export function sanitizeBattleGarageLock(raw: unknown): BattleGarageLock | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.version !== 2) return null;
  if (typeof rec.battleId !== 'string' || rec.battleId.trim().length === 0) return null;
  if (typeof rec.garageId !== 'string' || typeof rec.garageName !== 'string') return null;
  if (!Array.isArray(rec.lineup) || rec.lineup.length !== GARAGE_BATTLE_RULES.tanksPerGarage) return null;

  try {
    const lineup = rec.lineup.map((item) => {
      if (!item || typeof item !== 'object') throw new Error('车库蓝图不是对象');
      return normalizeUnitBlueprint(cloneBlueprint(item as UnitBlueprint));
    });
    for (const blueprint of lineup) {
      if (!assembleUnit(blueprint).compatible) return null;
    }
    const composition = compositionOfBlueprints(lineup);
    if (!isExpectedComposition(composition)) return null;
    const lockedAt = typeof rec.lockedAt === 'number' && Number.isFinite(rec.lockedAt) ? rec.lockedAt : Date.now();
    return {
      version: 2,
      battleId: rec.battleId,
      garageId: rec.garageId,
      garageName: rec.garageName,
      lineup,
      composition,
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