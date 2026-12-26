/**
 * 账号系统（src/account/accountStore.ts）自动化测试
 *
 * 覆盖：
 * 1. 规则校验：账号 / 密码规则、登录标识归一化（纯数字按 UID 数字段处理）；
 * 2. 注册：唯一 UID 顺序分配（TK-100001 起）、账号查重（忽略大小写）、错误分支；
 * 3. 密码安全：只存加盐 SHA-256 哈希（不存明文），同密码不同盐 → 不同哈希；公开视图不含哈希与盐；
 * 4. 登录：账号名（忽略大小写）/ UID / 纯数字 UID 均可登录；密码错误 / 账号不存在 / 空值分支；
 * 5. 会话：登录写入会话、刷新（新实例同存储）可恢复、退出只清会话、游客会话无 UID、记住账号。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCOUNT_RULES,
  ACCOUNT_STORAGE_KEYS,
  AccountStore,
  normalizeIdentifier,
  validatePassword,
  validateUsername,
  type StorageLike,
} from '../src/account/accountStore';

function memoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

function makeStore(storage = memoryStorage()): { store: AccountStore; storage: ReturnType<typeof memoryStorage> } {
  let clock = 1_800_000_000_000;
  const store = new AccountStore(storage, {
    now: () => {
      clock += 1000;
      return clock;
    },
  });
  return { store, storage };
}

describe('账号系统（AccountStore）', () => {
  it('规则校验与标识归一化', () => {
    assert.equal(ACCOUNT_RULES.uidStart, 100001);
    assert.equal(validateUsername('ab'), '账号长度需为 3–20 位（当前 2 位）');
    assert.match(validateUsername('a b') ?? '', /只能包含中文、字母、数字/);
    assert.equal(validateUsername('commander-07'), null);
    assert.equal(validateUsername('铁拳_01'), null);

    assert.match(validatePassword('ab12') ?? '', /密码长度需为 6–32 位/);
    assert.equal(validatePassword('abcdef'), '密码需同时包含字母与数字');
    assert.equal(validatePassword('123456'), '密码需同时包含字母与数字');
    assert.equal(validatePassword('abc123'), null);

    assert.equal(normalizeIdentifier('100001'), 'TK-100001');
    assert.equal(normalizeIdentifier(' 1001 '), 'TK-001001');
    assert.equal(normalizeIdentifier(' tk-100001 '), 'tk-100001');
    assert.equal(normalizeIdentifier('commander-07'), 'commander-07');
  });

  it('注册：唯一 UID 顺序分配、账号查重（忽略大小写）与错误分支', async () => {
    const { store } = makeStore();

    const first = await store.register({ username: 'commander-07', password: 'abc123', confirmPassword: 'abc123' });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.value.account.uid, 'TK-100001');
    assert.equal(first.value.account.username, 'commander-07');
    assert.equal(first.value.account.displayName, 'commander-07');
    assert.equal(first.value.session.uid, 'TK-100001');
    assert.equal(first.value.session.guest, false);
    assert.ok(first.value.account.createdAt > 0);
    assert.equal(first.value.account.lastLoginAt, first.value.account.createdAt);

    const second = await store.register({ username: 'Iron-Fist', password: 'xyz789', displayName: '铁拳' });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.value.account.uid, 'TK-100002');
    assert.equal(second.value.account.displayName, '铁拳');

    // 查重忽略大小写
    const dup = await store.register({ username: 'COMMANDER-07', password: 'abc123' });
    assert.equal(dup.ok, false);
    if (dup.ok) return;
    assert.equal(dup.code, 'username-taken');
    assert.match(dup.message, /已被注册/);

    const badName = await store.register({ username: 'a b', password: 'abc123' });
    assert.equal(badName.ok, false);
    if (!badName.ok) assert.equal(badName.code, 'username-invalid');

    const badPw = await store.register({ username: 'rookie-01', password: 'abcdef' });
    assert.equal(badPw.ok, false);
    if (!badPw.ok) assert.equal(badPw.code, 'password-invalid');

    const mismatch = await store.register({ username: 'rookie-01', password: 'abc123', confirmPassword: 'abc124' });
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.code, 'password-mismatch');

    assert.deepEqual(
      store.listAccounts().map((a) => a.uid),
      ['TK-100001', 'TK-100002'],
    );
  });

  it('UID 分配不与已有账号冲突（取现有最大编号 + 1）', async () => {
    const storage = memoryStorage();
    storage.setItem(
      ACCOUNT_STORAGE_KEYS.records,
      JSON.stringify([
        {
          uid: 'TK-100009',
          username: 'veteran',
          displayName: '老兵',
          passwordHash: 'a'.repeat(64),
          passwordSalt: 'b'.repeat(32),
          createdAt: 1,
          lastLoginAt: 1,
        },
      ]),
    );
    const { store } = makeStore(storage);
    const result = await store.register({ username: 'newbie-01', password: 'abc123' });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.value.account.uid, 'TK-100010');
  });

  it('密码安全：只保存加盐哈希，不保存明文；同密码不同盐得到不同哈希；公开视图不含哈希与盐', async () => {
    const { store, storage } = makeStore();
    const a = await store.register({ username: 'alpha-01', password: 'same123' });
    const b = await store.register({ username: 'bravo-02', password: 'same123' });
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);

    const raw = storage.dump()[ACCOUNT_STORAGE_KEYS.records] ?? '';
    assert.equal(raw.includes('same123'), false, '存储中不应出现明文密码');

    const records = JSON.parse(raw) as Array<Record<string, unknown>>;
    assert.equal(records.length, 2);
    for (const record of records) {
      assert.match(String(record.passwordHash), /^[0-9a-f]{64}$/, '哈希应为 SHA-256 十六进制');
      assert.match(String(record.passwordSalt), /^[0-9a-f]{32}$/, '盐应为 16 字节随机十六进制');
      assert.equal('password' in record, false);
    }
    assert.notEqual(records[0].passwordSalt, records[1].passwordSalt, '每账号独立随机盐');
    assert.notEqual(records[0].passwordHash, records[1].passwordHash, '同密码不同盐 → 不同哈希');

    const publicAccount = store.listAccounts()[0];
    assert.equal('passwordHash' in publicAccount, false);
    assert.equal('passwordSalt' in publicAccount, false);
  });

  it('登录：账号名（忽略大小写）/ UID / 纯数字 UID 均可登录，错误分支明确', async () => {
    const { store } = makeStore();
    const reg = await store.register({ username: 'commander-07', password: 'abc123' });
    assert.equal(reg.ok, true);

    const byName = await store.login('Commander-07', 'abc123');
    assert.equal(byName.ok, true);
    if (byName.ok) assert.equal(byName.value.account.uid, 'TK-100001');

    const byUid = await store.login('TK-100001', 'abc123');
    assert.equal(byUid.ok, true);

    const byDigits = await store.login('100001', 'abc123');
    assert.equal(byDigits.ok, true);

    const wrong = await store.login('commander-07', 'wrong123');
    assert.equal(wrong.ok, false);
    if (!wrong.ok) {
      assert.equal(wrong.code, 'wrong-password');
      assert.match(wrong.message, /密码错误/);
    }

    const missing = await store.login('nobody-99', 'abc123');
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.code, 'account-not-found');

    const noId = await store.login('   ', 'abc123');
    assert.equal(noId.ok, false);
    if (!noId.ok) assert.equal(noId.code, 'identifier-required');

    const noPw = await store.login('commander-07', '');
    assert.equal(noPw.ok, false);
    if (!noPw.ok) assert.equal(noPw.code, 'password-required');
  });

  it('会话：登录后持久化可恢复（刷新）、退出只清会话、游客会话无 UID、记住账号', async () => {
    const storage = memoryStorage();
    const { store } = makeStore(storage);
    const reg = await store.register({ username: 'commander-07', password: 'abc123' });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const current = store.getCurrentAccount();
    assert.equal(current?.uid, 'TK-100001');
    assert.equal(store.getSession()?.guest, false);

    // 模拟刷新：新实例读取同一存储 → 会话恢复
    const refreshed = makeStore(storage).store;
    assert.equal(refreshed.getSession()?.uid, 'TK-100001');
    assert.equal(refreshed.getCurrentAccount()?.username, 'commander-07');

    // 退出登录：仅清会话，账号保留且可再次登录
    refreshed.logout();
    assert.equal(refreshed.getSession(), null);
    assert.equal(refreshed.getCurrentAccount(), null);
    assert.equal(refreshed.listAccounts().length, 1);
    const again = await refreshed.login('commander-07', 'abc123');
    assert.equal(again.ok, true);

    // 游客会话：无 UID，不创建账号
    const guestSession = refreshed.loginAsGuest();
    assert.equal(guestSession.guest, true);
    assert.equal(guestSession.uid, '');
    assert.equal(refreshed.getSession()?.guest, true);
    assert.equal(refreshed.getCurrentAccount(), null);
    assert.equal(refreshed.listAccounts().length, 1);

    // 记住账号
    refreshed.rememberIdentifier('commander-07');
    assert.equal(refreshed.getRememberedIdentifier(), 'commander-07');
    refreshed.rememberIdentifier(null);
    assert.equal(refreshed.getRememberedIdentifier(), '');
  });
});
