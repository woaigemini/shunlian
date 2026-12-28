/**
 * 玩家昵称系统（纯逻辑，无 DOM 依赖）
 *
 * 设计要点：
 * - 昵称独立于登录账号：账号首次登录时以账号显示名作为默认昵称；
 *   玩家在设置页手动保存后标记为自定义昵称，之后切换本机账号也会保留；
 * - 存储以 NicknameStore 为边界，默认使用浏览器 localStorage，可注入 StorageLike（测试 / 未来后端）；
 * - 校验规则：1–12 个显示字符（按 Unicode code point 计数，支持中文 / emoji），
 *   禁止换行与控制字符；对外提供 normalizeNickname 供 URL / 网络消息等场景安全截断。
 */
import type { StorageLike } from '../account/accountStore';

export const NICKNAME_STORAGE_KEY = 'tank.arena.nickname.v1';
export const DEFAULT_NICKNAME = '指挥官-07';

export const NICKNAME_RULES = {
  min: 1,
  max: 12,
} as const;

/** 本地存储的昵称档案：custom = 玩家手动设置（不再跟随账号显示名） */
interface StoredNickname {
  version: 1;
  nickname: string;
  custom: boolean;
  /** 归属账号 UID；游客或未登录为空字符串 */
  account: string;
}

export type NicknameResult =
  | { ok: true; nickname: string }
  | { ok: false; error: string };

/** 昵称显示字符数（按 code point 计数，避免 emoji 被算成 2 个字符） */
export function countNicknameChars(raw: string): number {
  return Array.from(String(raw ?? '')).length;
}

/**
 * 规范化昵称：折叠连续空白并截断到上限。
 * 用于 URL / 联机消息等外部输入，保证写入 HUD 的文本始终是安全短文本。
 */
export function normalizeNickname(raw: string): string {
  const compact = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return Array.from(compact).slice(0, NICKNAME_RULES.max).join('');
}

/** 校验昵称；通过返回 null，否则返回给界面展示的中文错误文案 */
export function validateNickname(raw: string): string | null {
  const value = String(raw ?? '').trim();
  if (!value) return '昵称不能为空';
  if (/[\u0000-\u001f\u007f]/.test(value)) return '昵称不能包含换行或控制字符';
  const length = countNicknameChars(value);
  if (length < NICKNAME_RULES.min) return `昵称至少需要 ${NICKNAME_RULES.min} 个字符`;
  if (length > NICKNAME_RULES.max) {
    return `昵称最多 ${NICKNAME_RULES.max} 个字符（当前 ${length} 个）`;
  }
  return null;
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

/**
 * 昵称档案仓库。
 * - getNickname() 永远返回可直接显示的昵称（缺省为 DEFAULT_NICKNAME）；
 * - applyAccount() 在登录后调用：无档案时写入账号显示名，档案来自其他账号且未自定义时同步新账号显示名；
 * - setNickname() 保存玩家自定义昵称并持久化。
 */
export class NicknameStore {
  private readonly storage: StorageLike;

  constructor(storage?: StorageLike | null) {
    this.storage = storage ?? resolveDefaultStorage();
  }

  /** 当前昵称（读取失败 / 无存档时返回默认昵称） */
  getNickname(): string {
    return this.readStored()?.nickname ?? DEFAULT_NICKNAME;
  }

  /** 是否已由玩家手动设置过昵称 */
  isCustom(): boolean {
    return this.readStored()?.custom === true;
  }

  /**
   * 登录成功后同步账号默认昵称：
   * - 没有昵称档案：使用账号显示名；
   * - 上次是账号默认昵称且换了账号：跟随新账号显示名；
   * - 玩家已手动设置：保持玩家昵称不变。
   */
  applyAccount(displayName: string, uid: string): string {
    const fallback = normalizeNickname(displayName) || DEFAULT_NICKNAME;
    const stored = this.readStored();
    if (!stored) {
      this.write({ version: 1, nickname: fallback, custom: false, account: uid });
      return fallback;
    }
    if (!stored.custom && stored.account !== uid) {
      this.write({ version: 1, nickname: fallback, custom: false, account: uid });
      return fallback;
    }
    return stored.nickname;
  }

  /** 保存自定义昵称；account 用于记录该昵称的归属账号（游客传空字符串） */
  setNickname(raw: string, account = ''): NicknameResult {
    const error = validateNickname(raw);
    if (error) return { ok: false, error };
    const nickname = normalizeNickname(raw);
    this.write({ version: 1, nickname, custom: true, account });
    return { ok: true, nickname };
  }

  /**
   * 游客登录：保留玩家自定义昵称；若当前只是上一个账号的默认昵称，则恢复为默认昵称，
   * 避免游客沿用他人账号名。
   */
  applyGuest(): string {
    const stored = this.readStored();
    if (!stored) return DEFAULT_NICKNAME;
    if (!stored.custom && stored.account !== '') {
      this.write({ version: 1, nickname: DEFAULT_NICKNAME, custom: false, account: '' });
      return DEFAULT_NICKNAME;
    }
    return stored.nickname;
  }

  /** 清除本地昵称档案（测试 / 未来「恢复默认昵称」入口使用） */
  reset(): void {
    try {
      this.storage.removeItem(NICKNAME_STORAGE_KEY);
    } catch {
      /* 忽略存储异常 */
    }
  }

  private readStored(): StoredNickname | null {
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(NICKNAME_STORAGE_KEY);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      // 兼容早期直接存纯字符串的格式
      if (!raw.startsWith('{')) {
        const legacy = normalizeNickname(raw);
        return legacy ? { version: 1, nickname: legacy, custom: true, account: '' } : null;
      }
      const parsed = JSON.parse(raw) as Partial<StoredNickname>;
      const nickname = normalizeNickname(parsed.nickname ?? '');
      if (!nickname) return null;
      return {
        version: 1,
        nickname,
        custom: parsed.custom === true,
        account: typeof parsed.account === 'string' ? parsed.account : '',
      };
    } catch {
      return null;
    }
  }

  private write(record: StoredNickname): void {
    try {
      this.storage.setItem(NICKNAME_STORAGE_KEY, JSON.stringify(record));
    } catch {
      /* 存储不可用时退化为当前会话内生效 */
    }
  }
}

export function createNicknameStore(storage?: StorageLike | null): NicknameStore {
  return new NicknameStore(storage);
}

/** 便捷读取当前设备昵称（beta 等独立页面直接打开时使用） */
export function loadNickname(): string {
  try {
    return createNicknameStore().getNickname();
  } catch {
    return DEFAULT_NICKNAME;
  }
}