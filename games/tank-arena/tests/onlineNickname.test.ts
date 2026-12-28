/**
 * 联机昵称握手工具（src/net/onlineTypes.ts）自动化测试
 *
 * 覆盖：
 * 1. 本机 hi 握手消息携带规范化后的昵称；
 * 2. 对手昵称解析：字符串 / 非字符串 / 空白 / 超长输入；
 * 3. 空昵称不写入消息体，避免无意义网络字段。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildOnlineHi, opponentNicknameFrom } from '../src/net/onlineTypes';

describe('联机昵称握手工具', () => {
  it('本机 hi 消息携带昵称', () => {
    assert.deepEqual(buildOnlineHi('host', '铁血指挥官'), {
      t: 'hi',
      role: 'host',
      nick: '铁血指挥官',
    });
    assert.deepEqual(buildOnlineHi('guest', '  夜枭  '), { t: 'hi', role: 'guest', nick: '夜枭' });
  });

  it('空昵称不写入消息体', () => {
    assert.deepEqual(buildOnlineHi('host', ''), { t: 'hi', role: 'host' });
    assert.deepEqual(buildOnlineHi('guest', undefined), { t: 'hi', role: 'guest' });
    assert.deepEqual(buildOnlineHi('host', '   '), { t: 'hi', role: 'host' });
  });

  it('对手昵称解析与极限长度截断', () => {
    assert.equal(opponentNicknameFrom('夜枭'), '夜枭');
    assert.equal(opponentNicknameFrom('  夜  枭  '), '夜 枭');
    assert.equal(opponentNicknameFrom('一二三四五六七八九十一二三'), '一二三四五六七八九十一二');
    assert.equal(opponentNicknameFrom(undefined), '');
    assert.equal(opponentNicknameFrom(12345), '');
    assert.equal(opponentNicknameFrom({ nick: '夜枭' }), '');
  });
});