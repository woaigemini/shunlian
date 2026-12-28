/*! © @woaigemini · 坦克对战 · 署名与水印保留协议见 ATTRIBUTION.md */
/**
 * 人机对战 · 本地作战程序存储
 *
 * 菜单导入的 TA-TACTIC/1 文件会保存到 localStorage（原文件级校验后重新序列化），
 * 战斗页（beta.html）启动时再读取并注册到作战程序注册表。
 * 存储内容同样按协议逐条重新校验，任何被篡改 / 损坏的记录会被直接丢弃。
 */

import { registerBotTactic, type BotTacticDef } from './tactics';
import { parseTacticProgram, serializeTacticProgram } from './programFile';

export const CUSTOM_TACTIC_STORAGE_KEY = 'ta-custom-tactics-v1';
export const TACTIC_PROGRAM_STORE_PROTOCOL = 'tank-arena-tactic-store';
export const TACTIC_PROGRAM_STORE_VERSION = 1;
/** 本地最多保存 8 个自定义作战程序，避免无限增长 */
export const MAX_CUSTOM_TACTICS = 8;

export interface TacticProgramStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type TacticProgramStoreErrorCode = 'storage-unavailable' | 'store-full';

export class TacticProgramStoreError extends Error {
  readonly code: TacticProgramStoreErrorCode;

  constructor(code: TacticProgramStoreErrorCode, message: string) {
    super(message);
    this.name = 'TacticProgramStoreError';
    this.code = code;
  }
}

export interface CustomTacticCollection {
  /** 通过协议校验的程序（按导入顺序，同 ID 后导入覆盖先导入） */
  readonly programs: BotTacticDef[];
  /** 被丢弃的记录数量（损坏 / 超限 / 非协议内容） */
  readonly invalid: number;
}

interface StoredPayload {
  protocol?: unknown;
  version?: unknown;
  programs?: unknown;
}

function defaultStorage(): TacticProgramStorage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    // 隐私模式 / 内嵌 WebView 可能禁用 localStorage
    return null;
  }
}

function readPayload(storage: TacticProgramStorage): StoredPayload | null {
  let raw: string | null;
  try {
    raw = storage.getItem(CUSTOM_TACTIC_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as StoredPayload;
  } catch {
    return null;
  }
}

/**
 * 读取本地全部自定义作战程序。
 * 每条记录都重新走 TA-TACTIC/1 校验，非法内容不会进入游戏。
 */
export function loadCustomTacticPrograms(
  storage: TacticProgramStorage | null = defaultStorage(),
): CustomTacticCollection {
  if (!storage) return { programs: [], invalid: 0 };
  const payload = readPayload(storage);
  if (!payload) return { programs: [], invalid: 0 };
  if (
    payload.protocol !== TACTIC_PROGRAM_STORE_PROTOCOL ||
    payload.version !== TACTIC_PROGRAM_STORE_VERSION ||
    !Array.isArray(payload.programs)
  ) {
    return { programs: [], invalid: 1 };
  }

  const byId = new Map<string, BotTacticDef>();
  let invalid = 0;
  for (const entry of payload.programs) {
    if (typeof entry !== 'string') {
      invalid += 1;
      continue;
    }
    try {
      const { definition } = parseTacticProgram(entry);
      byId.set(definition.id, definition);
    } catch {
      invalid += 1;
    }
  }

  const programs = [...byId.values()].slice(0, MAX_CUSTOM_TACTICS);
  return { programs, invalid };
}

/**
 * 保存一个已通过协议校验的作战程序。
 * 同 ID 覆盖旧版本；超过上限抛出 store-full。
 */
export function saveCustomTacticProgram(
  definition: BotTacticDef,
  storage: TacticProgramStorage | null = defaultStorage(),
): void {
  if (!storage) {
    throw new TacticProgramStoreError('storage-unavailable', '当前浏览器无法使用本地存储，导入失败');
  }
  const current = loadCustomTacticPrograms(storage).programs;
  const remaining = current.filter((program) => program.id !== definition.id);
  if (remaining.length >= MAX_CUSTOM_TACTICS) {
    throw new TacticProgramStoreError('store-full', `最多保存 ${MAX_CUSTOM_TACTICS} 个本地作战程序`);
  }
  const next = [...remaining, definition];
  const payload = {
    protocol: TACTIC_PROGRAM_STORE_PROTOCOL,
    version: TACTIC_PROGRAM_STORE_VERSION,
    programs: next.map((program) => serializeTacticProgram(program)),
  };
  try {
    storage.setItem(CUSTOM_TACTIC_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    throw new TacticProgramStoreError('storage-unavailable', '本地存储写入失败（可能空间不足）');
  }
}

/**
 * 读取并注册本地作战程序到全局注册表。
 * 菜单页与战斗页（beta.html）都需要在构建阵容前调用一次。
 */
export function registerStoredCustomTactics(
  storage: TacticProgramStorage | null = defaultStorage(),
): BotTacticDef[] {
  const { programs } = loadCustomTacticPrograms(storage);
  for (const program of programs) {
    try {
      registerBotTactic(program);
    } catch {
      // 与内置程序冲突等异常记录直接跳过，不影响游戏启动
    }
  }
  return programs;
}