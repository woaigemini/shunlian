/*! © @woaigemini · 坦克对战 · 署名与水印保留协议见 ATTRIBUTION.md */
/**
 * 玩家生涯战绩（纯逻辑，无 DOM 依赖）
 *
 * 设计要点：
 * - 主界面「生涯数据」栏（总场次 / 胜率 / 击毁 / 最高连胜）的唯一数据源；
 * - 每完成一局真实对战（基地被毁 / 超时平局）由战斗页写入一条结果，刷新 / 重开浏览器后仍保留；
 * - 按账号 UID 分别记忆：登录账号各存一份，游客与未登录共用一个 guest 档；
 * - 存储以 CareerStore 为边界，默认使用浏览器 localStorage，可注入任意 StorageLike（Node 测试 / 未来后端接口）。
 */

import { ACCOUNT_STORAGE_KEYS, type StorageLike } from '../account/accountStore';

export const CAREER_STORAGE_PREFIX = 'tank.arena.career.v1.';
/** 游客 / 未登录账号共用的档案归属 */
export const CAREER_GUEST_OWNER = 'guest';

/** 玩家生涯累计数据（全部为真实对局累计值） */
export interface CareerStats {
  /** 已完成对局总数（胜 + 负 + 平） */
  battles: number;
  wins: number;
  losses: number;
  draws: number;
  /** 累计击毁敌方单位数 */
  kills: number;
  /** 历史最高连胜 */
  bestWinStreak: number;
  /** 当前连胜（失败 / 平局清零） */
  currentWinStreak: number;
  /** 最近一次更新（毫秒时间戳） */
  updatedAt: number;
}

/** 一局结束时的结果（由战斗页在胜利 / 失败 / 平局判定时采集） */
export interface BattleOutcome {
  /** player = 玩家方胜利；enemy = 敌方胜利；null = 平局 */
  winner: 'player' | 'enemy' | null;
  /** 本局玩家方击毁的敌方单位数 */
  kills: number;
}

export function emptyCareerStats(): CareerStats {
  return {
    battles: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    kills: 0,
    bestWinStreak: 0,
    currentWinStreak: 0,
    updatedAt: 0,
  };
}

/** 把外部存档里的数值清洗为非负整数（负数 / 小数 / NaN / 非数字一律按 0 处理） */
function toSafeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** 解析本地存档；缺失 / 损坏 / 非法结构一律回退为空档案，避免坏数据让主界面崩溃 */
export function parseCareerStats(raw: string | null): CareerStats {
  if (!raw) return emptyCareerStats();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return emptyCareerStats();
    const record = parsed as Record<string, unknown>;
    const wins = toSafeCount(record.wins);
    const losses = toSafeCount(record.losses);
    const draws = toSafeCount(record.draws);
    const battles = Math.max(toSafeCount(record.battles), wins + losses + draws);
    return {
      battles,
      wins,
      losses,
      draws,
      kills: toSafeCount(record.kills),
      bestWinStreak: toSafeCount(record.bestWinStreak),
      currentWinStreak: toSafeCount(record.currentWinStreak),
      updatedAt:
        typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : 0,
    };
  } catch {
    return emptyCareerStats();
  }
}

/** 胜率（0–100 的整数百分比）：总场次为 0 时显示 0% */
export function winRatePercent(stats: CareerStats): number {
  if (stats.battles <= 0 || stats.wins <= 0) return 0;
  return Math.round((Math.min(stats.wins, stats.battles) / stats.battles) * 100);
}

/** 把一局结果累加进生涯档案（纯函数，不写存储） */
export function applyBattleResult(stats: CareerStats, outcome: BattleOutcome, now = Date.now()): CareerStats {
  const next: CareerStats = {
    ...stats,
    battles: stats.battles + 1,
    kills: stats.kills + toSafeCount(outcome.kills),
    updatedAt: now,
  };
  if (outcome.winner === 'player') {
    next.wins = stats.wins + 1;
    next.currentWinStreak = stats.currentWinStreak + 1;
    next.bestWinStreak = Math.max(stats.bestWinStreak, next.currentWinStreak);
  } else if (outcome.winner === 'enemy') {
    next.losses = stats.losses + 1;
    next.currentWinStreak = 0;
  } else {
    next.draws = stats.draws + 1;
    next.currentWinStreak = 0;
  }
  return next;
}

/** 当前生涯档案归属：登录账号取 UID，游客 / 未登录使用 guest 档 */
export function resolveCareerOwnerId(storage: StorageLike): string {
  try {
    const raw = storage.getItem(ACCOUNT_STORAGE_KEYS.session);
    if (!raw) return CAREER_GUEST_OWNER;
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (parsed && typeof parsed.uid === 'string' && parsed.uid.trim()) return parsed.uid.trim();
  } catch {
    // 会话损坏 / 存储不可用：按游客档处理
  }
  return CAREER_GUEST_OWNER;
}

/** 生涯档案存储键（按归属隔离） */
export function careerStorageKey(ownerId: string): string {
  return `${CAREER_STORAGE_PREFIX}${ownerId.trim() || CAREER_GUEST_OWNER}`;
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function resolveDefaultStorage(): StorageLike {
  try {
    const ls = globalThis.localStorage;
    if (ls) {
      return {
        getItem: (key) => ls.getItem(key),
        setItem: (key, value) => {
          ls.setItem(key, value);
        },
        removeItem: (key) => {
          ls.removeItem(key);
        },
      };
    }
  } catch {
    // 隐私模式等场景下 localStorage 不可访问：退回内存存储
  }
  return createMemoryStorage();
}

export interface CareerStoreOptions {
  /** 时间源（默认 Date.now），便于测试 */
  now?: () => number;
}

/**
 * 生涯档案仓库。
 * - load / loadCurrent 永远返回可直接展示的合法数据；
 * - record / recordCurrent 累加一局并写入本地存档（存储不可用时仅本次会话保留返回值）。
 */
export class CareerStore {
  private readonly storage: StorageLike;
  private readonly now: () => number;

  constructor(storage?: StorageLike | null, options: CareerStoreOptions = {}) {
    this.storage = storage ?? resolveDefaultStorage();
    this.now = options.now ?? (() => Date.now());
  }

  load(ownerId: string): CareerStats {
    try {
      return parseCareerStats(this.storage.getItem(careerStorageKey(ownerId)));
    } catch {
      return emptyCareerStats();
    }
  }

  /** 读取当前登录账号（或游客）的生涯档案 */
  loadCurrent(): CareerStats {
    return this.load(resolveCareerOwnerId(this.storage));
  }

  record(ownerId: string, outcome: BattleOutcome): CareerStats {
    const next = applyBattleResult(this.load(ownerId), outcome, this.now());
    try {
      this.storage.setItem(careerStorageKey(ownerId), JSON.stringify(next));
    } catch {
      // 存储写入失败：返回本次累加结果，界面仍可显示，但刷新后不保留
    }
    return next;
  }

  /** 把一局结果记到当前登录账号（或游客）名下 */
  recordCurrent(outcome: BattleOutcome): CareerStats {
    return this.record(resolveCareerOwnerId(this.storage), outcome);
  }
}

/** 创建默认生涯仓库（浏览器 localStorage；不可用时自动退回内存存储） */
export function createCareerStore(): CareerStore {
  return new CareerStore();
}