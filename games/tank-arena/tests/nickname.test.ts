/**
 * 玩家昵称系统（src/player/nickname.ts）自动化测试
 *
 * 覆盖：
 * 1. 校验：空昵称 / 控制字符 / 超长 / emoji 显示字符计数 / 首尾空白折叠；
 * 2. 存储：自定义昵称持久化、跨实例恢复、reset 清除；
 * 3. 账号联动：首次登录采用账号显示名、未自定义时换账号跟随新显示名、自定义后不被账号覆盖；
 * 4. 兼容：早期纯字符串格式读取。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type { StorageLike } from '../src/account/accountStore';
import {
  DEFAULT_NICKNAME,
  NICKNAME_RULES,
  NICKNAME_STORAGE_KEY,
  NicknameStore,
  countNicknameChars,
  normalizeNickname,
  validateNickname,
} from '../src/player/nickname';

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

describe('玩家昵称系统（NicknameStore）', () => {
  it('昵称校验与规范化', () => {
    assert.equal(NICKNAME_RULES.max, 12);
    assert.equal(normalizeNickname('  铁血   指挥官  '), '铁血 指挥官');
    assert.equal(normalizeNickname(''), '');
    assert.equal(validateNickname(''), '昵称不能为空');
    assert.equal(validateNickname('   '), '昵称不能为空');
    assert.match(validateNickname('坏\n昵称') ?? '', /换行或控制字符/);
    assert.match(validateNickname('一二三四五六七八九十一二三') ?? '', /最多 12 个字符/);
    assert.equal(validateNickname('一二三四五六七八九十一二'), null);
    assert.equal(countNicknameChars('🚀🚀'), 2);
    assert.equal(validateNickname('🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀'), null);
    assert.match(validateNickname('🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀') ?? '', /最多 12 个字符/);
  });

  it('默认昵称与自定义昵称持久化', () => {
    const storage = memoryStorage();
    const store = new NicknameStore(storage);
    assert.equal(store.getNickname(), DEFAULT_NICKNAME);
    assert.equal(store.isCustom(), false);

    const result = store.setNickname('  夜枭  ', 'TK-100001');
    assert.deepEqual(result, { ok: true, nickname: '夜枭' });
    assert.equal(store.getNickname(), '夜枭');
    assert.equal(store.isCustom(), true);

    // 刷新页面（新实例同存储）仍能恢复
    const reopened = new NicknameStore(storage);
    assert.equal(reopened.getNickname(), '夜枭');

    reopened.reset();
    assert.equal(reopened.getNickname(), DEFAULT_NICKNAME);
    assert.equal(storage.dump()[NICKNAME_STORAGE_KEY], undefined);
  });

  it('非法昵称不会覆盖已有昵称', () => {
    const store = new NicknameStore(memoryStorage());
    assert.equal(store.setNickname('合法昵称').ok, true);
    const failed = store.setNickname('');
    assert.equal(failed.ok, false);
    assert.equal(store.getNickname(), '合法昵称');
  });

  it('账号默认昵称联动', () => {
    const store = new NicknameStore(memoryStorage());

    // 首次登录：账号显示名成为昵称
    assert.equal(store.applyAccount('铁血指挥官', 'TK-100001'), '铁血指挥官');
    assert.equal(store.isCustom(), false);

    // 未自定义时换账号：跟随新账号显示名
    assert.equal(store.applyAccount('风暴之眼', 'TK-100002'), '风暴之眼');

    // 手动设置后切换账号：保留玩家自定义昵称
    assert.equal(store.setNickname('我的战斗昵称', 'TK-100002').ok, true);
    assert.equal(store.applyAccount('另一个账号', 'TK-100003'), '我的战斗昵称');
  });

  it('游客登录不沿用上一个账号的默认昵称', () => {
    const store = new NicknameStore(memoryStorage());
    assert.equal(store.applyAccount('账号昵称', 'TK-100001'), '账号昵称');
    assert.equal(store.applyGuest(), DEFAULT_NICKNAME);
    assert.equal(store.isCustom(), false);

    // 自定义昵称则跨账号 / 游客保留
    assert.equal(store.setNickname('我的昵称', 'TK-100001').ok, true);
    assert.equal(store.applyGuest(), '我的昵称');
  });

  it('兼容早期纯字符串存储格式', () => {
    const storage = memoryStorage();
    storage.setItem(NICKNAME_STORAGE_KEY, '旧版昵称');
    const store = new NicknameStore(storage);
    assert.equal(store.getNickname(), '旧版昵称');
    assert.equal(store.isCustom(), true);
  });
});