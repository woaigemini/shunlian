/**
 * 账号系统（纯逻辑，无 DOM 依赖）· 本地账号仓库设计
 *
 * 设计要点（仅代码设计，不依赖服务器）：
 * - 每个账号拥有唯一 UID（TK-100001 起顺序分配，不可修改）、唯一账号名（登录名，忽略大小写）与加盐哈希密码；
 * - 密码永不明文保存：每账号独立随机盐 + SHA-256(salt + ':' + password)，只保存哈希与盐；
 * - 存储以 AccountStore 为边界：默认使用浏览器 localStorage，可注入任意 StorageLike（Node 测试 / 未来后端接口）；
 * - 会话（当前登录账号或游客）与「记住账号」独立持久化，刷新后自动恢复；
 * - 对外只返回 PublicAccount（不含哈希与盐）。
 *
 * 正式接入后端时的替换点：把 AccountStore 的 register / login / getSession / logout 换成 API 调用即可，
 * 页面层（loginScreen.ts / main.ts）只依赖 AccountStore 的公开方法，无需改动界面。
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AccountRecord {
  /** 唯一 UID：注册时分配，形如 TK-100001，不可修改 */
  uid: string;
  /** 账号（登录名，忽略大小写唯一） */
  username: string;
  /** 昵称（默认同账号） */
  displayName: string;
  /** 加盐密码哈希（SHA-256 十六进制），不保存明文密码 */
  passwordHash: string;
  /** 每账号独立随机盐（十六进制） */
  passwordSalt: string;
  createdAt: number;
  lastLoginAt: number;
}

export type PublicAccount = Omit<AccountRecord, 'passwordHash' | 'passwordSalt'>;

export type AccountErrorCode =
  | 'username-invalid'
  | 'username-taken'
  | 'password-invalid'
  | 'password-mismatch'
  | 'identifier-required'
  | 'password-required'
  | 'account-not-found'
  | 'wrong-password'
  | 'storage-unavailable';

export type AccountResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: AccountErrorCode; message: string };

export interface AccountSession {
  /** 账号 UID；游客会话为空字符串 */
  uid: string;
  guest: boolean;
  loginAt: number;
}

export interface RegisterInput {
  username: string;
  password: string;
  /** 注册时二次确认密码（传入则必须与 password 一致） */
  confirmPassword?: string;
  /** 可选昵称（默认取账号名） */
  displayName?: string;
}

export const ACCOUNT_STORAGE_KEYS = {
  records: 'tank.account.records.v1',
  session: 'tank.account.session.v1',
  remembered: 'tank.menu.login.account',
} as const;

export const ACCOUNT_RULES = {
  uidPrefix: 'TK-',
  uidStart: 100001,
  usernameMin: 3,
  usernameMax: 20,
  passwordMin: 6,
  passwordMax: 32,
  displayNameMax: 16,
} as const;

const USERNAME_PATTERN = /^[\u4e00-\u9fa5A-Za-z0-9_-]+$/;

/* ───────────────────────── 校验与工具（导出供界面实时提示） ───────────────────────── */

/** 账号名规则：3–20 位，支持中文、字母、数字、下划线、短横线 */
export function validateUsername(raw: string): string | null {
  const username = raw.trim();
  if (username.length < ACCOUNT_RULES.usernameMin || username.length > ACCOUNT_RULES.usernameMax) {
    return `账号长度需为 ${ACCOUNT_RULES.usernameMin}–${ACCOUNT_RULES.usernameMax} 位（当前 ${username.length} 位）`;
  }
  if (!USERNAME_PATTERN.test(username)) return '账号只能包含中文、字母、数字、下划线或短横线';
  return null;
}

/** 密码规则：6–32 位，且同时包含字母与数字 */
export function validatePassword(password: string): string | null {
  if (password.length < ACCOUNT_RULES.passwordMin || password.length > ACCOUNT_RULES.passwordMax) {
    return `密码长度需为 ${ACCOUNT_RULES.passwordMin}–${ACCOUNT_RULES.passwordMax} 位（当前 ${password.length} 位）`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return '密码需同时包含字母与数字';
  return null;
}

/** 登录标识归一化：纯数字视为 UID 数字段（100001 → TK-100001），其余原样去空白 */
export function normalizeIdentifier(raw: string): string {
  const value = raw.trim();
  if (/^\d{3,9}$/.test(value)) return `${ACCOUNT_RULES.uidPrefix}${value.padStart(6, '0')}`;
  return value;
}

function ok<T>(value: T): AccountResult<T> {
  return { ok: true, value };
}

function fail<T>(code: AccountErrorCode, message: string): AccountResult<T> {
  return { ok: false, code, message };
}

function toPublic(record: AccountRecord): PublicAccount {
  return {
    uid: record.uid,
    username: record.username,
    displayName: record.displayName,
    createdAt: record.createdAt,
    lastLoginAt: record.lastLoginAt,
  };
}

/** 定长比较，降低哈希比对时序差异 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function randomHexFromCrypto(bytes: number): string {
  const arr = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(arr);
  let out = '';
  for (const b of arr) out += b.toString(16).padStart(2, '0');
  return out;
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** 顺序分配唯一 UID：取现有最大编号 + 1（真实后端由数据库序列 / 服务端分配） */
function allocateUid(records: readonly AccountRecord[]): string {
  let max = ACCOUNT_RULES.uidStart - 1;
  for (const record of records) {
    const match = /^TK-(\d+)$/i.exec(record.uid);
    if (match) max = Math.max(max, Number.parseInt(match[1], 10));
  }
  return `${ACCOUNT_RULES.uidPrefix}${String(max + 1).padStart(6, '0')}`;
}

function findRecordIn(records: readonly AccountRecord[], identifier: string): AccountRecord | null {
  const normalized = normalizeIdentifier(identifier);
  if (!normalized) return null;
  const upper = normalized.toUpperCase();
  const lower = normalized.toLowerCase();
  return records.find((r) => r.uid.toUpperCase() === upper || r.username.toLowerCase() === lower) ?? null;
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

/* ───────────────────────── 账号仓库 ───────────────────────── */

export interface AccountStoreOptions {
  /** 时间源（默认 Date.now），便于测试 */
  now?: () => number;
  /** 随机盐生成（默认 crypto.getRandomValues），便于测试 */
  randomHex?: (bytes: number) => string;
}

export class AccountStore {
  private readonly storage: StorageLike;
  private readonly now: () => number;
  private readonly randomHex: (bytes: number) => string;

  constructor(storage?: StorageLike | null, options: AccountStoreOptions = {}) {
    this.storage = storage ?? resolveDefaultStorage();
    this.now = options.now ?? (() => Date.now());
    this.randomHex = options.randomHex ?? randomHexFromCrypto;
  }

  /** 全部账号（公开视图，不含密码哈希与盐） */
  listAccounts(): PublicAccount[] {
    return this.loadRecords().map(toPublic);
  }

  /** 按 UID 查找账号 */
  getAccountByUid(uid: string): PublicAccount | null {
    const target = uid.trim().toUpperCase();
    const found = this.loadRecords().find((r) => r.uid.toUpperCase() === target);
    return found ? toPublic(found) : null;
  }

  /** 按账号名或 UID 查找账号（忽略大小写；纯数字按 UID 数字段处理） */
  findAccount(identifier: string): PublicAccount | null {
    const record = findRecordIn(this.loadRecords(), identifier);
    return record ? toPublic(record) : null;
  }

  /**
   * 注册新账号：校验账号名 / 密码 → 查重 → 加盐哈希 → 分配唯一 UID → 保存并自动登录。
   */
  async register(input: RegisterInput): Promise<AccountResult<{ account: PublicAccount; session: AccountSession }>> {
    const username = input.username.trim();
    const usernameProblem = validateUsername(username);
    if (usernameProblem) return fail('username-invalid', usernameProblem);

    const records = this.loadRecords();
    if (records.some((r) => r.username.toLowerCase() === username.toLowerCase())) {
      return fail('username-taken', `账号「${username}」已被注册，请更换账号名或直接登录`);
    }

    const passwordProblem = validatePassword(input.password);
    if (passwordProblem) return fail('password-invalid', passwordProblem);
    if (input.confirmPassword !== undefined && input.confirmPassword !== input.password) {
      return fail('password-mismatch', '两次输入的密码不一致，请重新确认');
    }

    const displayName = (input.displayName ?? '').trim().slice(0, ACCOUNT_RULES.displayNameMax) || username;
    const passwordSalt = this.randomHex(16);
    const passwordHash = await hashPassword(input.password, passwordSalt);
    const now = this.now();
    const record: AccountRecord = {
      uid: allocateUid(records),
      username,
      displayName,
      passwordHash,
      passwordSalt,
      createdAt: now,
      lastLoginAt: now,
    };

    if (!this.saveRecords([...records, record])) {
      return fail('storage-unavailable', '本地存储不可用，账号未能保存');
    }
    const session = this.writeSession({ uid: record.uid, guest: false, loginAt: now });
    if (!session) return fail('storage-unavailable', '本地存储不可用，无法建立登录会话');
    return ok({ account: toPublic(record), session });
  }

  /**
   * 登录：账号名或 UID + 密码 → 校验加盐哈希 → 更新最近登录时间 → 建立会话。
   */
  async login(
    identifier: string,
    password: string,
  ): Promise<AccountResult<{ account: PublicAccount; session: AccountSession }>> {
    const raw = identifier.trim();
    if (!raw) return fail('identifier-required', '请输入账号或 UID');
    if (!password) return fail('password-required', '请输入密码');

    const records = this.loadRecords();
    const record = findRecordIn(records, raw);
    if (!record) return fail('account-not-found', `未找到账号「${raw}」，请检查账号 / UID 或先注册`);

    const candidate = await hashPassword(password, record.passwordSalt);
    if (!safeEqual(candidate, record.passwordHash)) return fail('wrong-password', '密码错误，请重新输入');

    const now = this.now();
    record.lastLoginAt = now;
    this.saveRecords(records);
    const session = this.writeSession({ uid: record.uid, guest: false, loginAt: now });
    if (!session) return fail('storage-unavailable', '本地存储不可用，无法建立登录会话');
    return ok({ account: toPublic(record), session });
  }

  /** 游客登录：不创建账号、不分配 UID，只建立游客会话 */
  loginAsGuest(): AccountSession {
    const session: AccountSession = { uid: '', guest: true, loginAt: this.now() };
    this.writeSession(session);
    return session;
  }

  /** 读取当前会话（账号会话会校验账号是否仍存在；失效则自动清除） */
  getSession(): AccountSession | null {
    const parsed = this.readJson(ACCOUNT_STORAGE_KEYS.session);
    if (!parsed || typeof parsed !== 'object') return null;
    const r = parsed as Record<string, unknown>;
    if (typeof r.loginAt !== 'number') return null;
    if (r.guest === true) return { uid: '', guest: true, loginAt: r.loginAt };
    if (typeof r.uid !== 'string' || !r.uid) return null;
    const record = this.loadRecords().find((item) => item.uid === r.uid);
    if (!record) {
      this.logout();
      return null;
    }
    return { uid: record.uid, guest: false, loginAt: r.loginAt };
  }

  /** 当前登录账号（游客或未登录返回 null） */
  getCurrentAccount(): PublicAccount | null {
    const session = this.getSession();
    if (!session || session.guest) return null;
    const record = this.loadRecords().find((item) => item.uid === session.uid);
    return record ? toPublic(record) : null;
  }

  /** 退出登录：仅清除会话，账号记录保留 */
  logout(): void {
    try {
      this.storage.removeItem(ACCOUNT_STORAGE_KEYS.session);
    } catch {
      // 忽略存储异常
    }
  }

  /** 记住 / 清除上次登录的账号标识 */
  rememberIdentifier(value: string | null): void {
    try {
      const text = (value ?? '').trim();
      if (text) this.storage.setItem(ACCOUNT_STORAGE_KEYS.remembered, text);
      else this.storage.removeItem(ACCOUNT_STORAGE_KEYS.remembered);
    } catch {
      // 忽略存储异常
    }
  }

  getRememberedIdentifier(): string {
    try {
      return this.storage.getItem(ACCOUNT_STORAGE_KEYS.remembered) ?? '';
    } catch {
      return '';
    }
  }

  /* ── 内部持久化 ── */

  private writeSession(session: AccountSession): AccountSession | null {
    try {
      this.storage.setItem(ACCOUNT_STORAGE_KEYS.session, JSON.stringify(session));
      return session;
    } catch {
      return null;
    }
  }

  private readJson(key: string): unknown {
    try {
      const raw = this.storage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }

  private loadRecords(): AccountRecord[] {
    const parsed = this.readJson(ACCOUNT_STORAGE_KEYS.records);
    if (!Array.isArray(parsed)) return [];
    const out: AccountRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      if (
        typeof r.uid !== 'string' ||
        !r.uid ||
        typeof r.username !== 'string' ||
        !r.username ||
        typeof r.passwordHash !== 'string' ||
        !r.passwordHash ||
        typeof r.passwordSalt !== 'string' ||
        !r.passwordSalt
      ) {
        continue;
      }
      out.push({
        uid: r.uid,
        username: r.username,
        displayName: typeof r.displayName === 'string' && r.displayName ? r.displayName : r.username,
        passwordHash: r.passwordHash,
        passwordSalt: r.passwordSalt,
        createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
        lastLoginAt: typeof r.lastLoginAt === 'number' ? r.lastLoginAt : 0,
      });
    }
    return out;
  }

  private saveRecords(records: AccountRecord[]): boolean {
    try {
      this.storage.setItem(ACCOUNT_STORAGE_KEYS.records, JSON.stringify(records));
      return true;
    } catch {
      return false;
    }
  }
}

/** 创建默认账号仓库（浏览器 localStorage；不可用时自动退回内存存储） */
export function createAccountStore(): AccountStore {
  return new AccountStore();
}
