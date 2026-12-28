/**
 * 玩家生涯战绩（src/player/careerStore.ts）自动化测试
 *
 * 覆盖：
 * 1. 空档案 / 损坏存档回退与胜率计算；
 * 2. 胜利、失败、平局的场次 / 击毁 / 连胜累计规则；
 * 3. 按账号 UID 分别记忆（游客独立），写入后可被新实例读取（localStorage 记忆语义）；
 * 4. 非法存档数值清洗（负数 / 小数 / NaN / 场次小于各结果之和）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CAREER_GUEST_OWNER,
  CAREER_STORAGE_PREFIX,
  CareerStore,
  applyBattleResult,
  careerStorageKey,
  emptyCareerStats,
  parseCareerStats,
  resolveCareerOwnerId,
  winRatePercent,
  type BattleOutcome,
} from '../src/player/careerStore';
import { ACCOUNT_STORAGE_KEYS, type StorageLike } from '../src/account/accountStore';

function memoryStorage(): StorageLike {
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

function writeSession(storage: StorageLike, uid: string, guest: boolean): void {
  storage.setItem(ACCOUNT_STORAGE_KEYS.session, JSON.stringify({ uid, guest, loginAt: 1 }));
}

const win: BattleOutcome = { winner: 'player', kills: 3 };
const loss: BattleOutcome = { winner: 'enemy', kills: 1 };
const draw: BattleOutcome = { winner: null, kills: 0 };

describe('玩家生涯战绩（CareerStore）', () => {
  it('空档案、损坏存档与胜率', () => {
    const empty = emptyCareerStats();
    assert.deepEqual(empty, {
      battles: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      kills: 0,
      bestWinStreak: 0,
      currentWinStreak: 0,
      updatedAt: 0,
    });
    assert.equal(winRatePercent(empty), 0);

    assert.deepEqual(parseCareerStats(null), empty);
    assert.deepEqual(parseCareerStats('not-json'), empty);
    assert.deepEqual(parseCareerStats('[]'), empty);
    assert.deepEqual(parseCareerStats('{"battles":"12","wins":null}'), empty);
  });

  it('胜利累加场次、击毁与当前 / 最高连胜', () => {
    const stats = applyBattleResult(applyBattleResult(emptyCareerStats(), win, 100), win, 200);
    assert.equal(stats.battles, 2);
    assert.equal(stats.wins, 2);
    assert.equal(stats.losses, 0);
    assert.equal(stats.draws, 0);
    assert.equal(stats.kills, 6);
    assert.equal(stats.currentWinStreak, 2);
    assert.equal(stats.bestWinStreak, 2);
    assert.equal(stats.updatedAt, 200);
    assert.equal(winRatePercent(stats), 100);
  });

  it('失败 / 平局中断当前连胜，历史最高连胜保留', () => {
    let stats = applyBattleResult(applyBattleResult(applyBattleResult(emptyCareerStats(), win), win), loss);
    assert.equal(stats.bestWinStreak, 2);
    assert.equal(stats.currentWinStreak, 0);
    assert.equal(stats.wins, 2);
    assert.equal(stats.losses, 1);
    assert.equal(stats.kills, 7); // 3 + 3 + 1（失败局仍可能有击毁）

    // 平局也中断连胜，但计入总场次
    stats = applyBattleResult(applyBattleResult(applyBattleResult(stats, win), win), draw);
    assert.equal(stats.bestWinStreak, 2);
    assert.equal(stats.currentWinStreak, 0);
    assert.equal(stats.battles, 6);
    assert.equal(stats.draws, 1);
    assert.equal(winRatePercent(stats), 67); // 4 胜 / 6 场 ≈ 66.7% → 四舍五入 67%
  });

  it('按账号 UID 分别记忆，游客使用独立档案', () => {
    const storage = memoryStorage();
    const store = new CareerStore(storage, { now: () => 500 });

    writeSession(storage, 'TK-100001', false);
    store.recordCurrent(win);
    store.recordCurrent(win);

    writeSession(storage, 'TK-100002', false);
    store.recordCurrent(loss);

    writeSession(storage, '', true);
    store.recordCurrent(draw);

    writeSession(storage, 'TK-100001', false);
    const first = store.loadCurrent();
    assert.equal(first.battles, 2);
    assert.equal(first.wins, 2);
    assert.equal(first.kills, 6);
    assert.equal(first.bestWinStreak, 2);

    writeSession(storage, 'TK-100002', false);
    const second = store.loadCurrent();
    assert.equal(second.battles, 1);
    assert.equal(second.losses, 1);

    writeSession(storage, '', true);
    const guest = store.loadCurrent();
    assert.equal(guest.battles, 1);
    assert.equal(guest.draws, 1);
  });

  it('档案键与归属解析', () => {
    const storage = memoryStorage();
    assert.equal(resolveCareerOwnerId(storage), CAREER_GUEST_OWNER);
    writeSession(storage, 'TK-100009', false);
    assert.equal(resolveCareerOwnerId(storage), 'TK-100009');
    writeSession(storage, '', true);
    assert.equal(resolveCareerOwnerId(storage), CAREER_GUEST_OWNER);

    assert.equal(careerStorageKey('TK-100001'), `${CAREER_STORAGE_PREFIX}TK-100001`);
    assert.equal(careerStorageKey(''), `${CAREER_STORAGE_PREFIX}${CAREER_GUEST_OWNER}`);
    assert.equal(careerStorageKey('  '), `${CAREER_STORAGE_PREFIX}${CAREER_GUEST_OWNER}`);

    storage.setItem(ACCOUNT_STORAGE_KEYS.session, '{broken');
    assert.equal(resolveCareerOwnerId(storage), CAREER_GUEST_OWNER);
  });

  it('写入后可被新实例读取（刷新 / 重开浏览器仍记忆）', () => {
    const storage = memoryStorage();
    const firstStore = new CareerStore(storage, { now: () => 1 });
    writeSession(storage, 'TK-100003', false);
    firstStore.recordCurrent({ winner: 'player', kills: 2 });

    const secondStore = new CareerStore(storage);
    const stats = secondStore.loadCurrent();
    assert.equal(stats.battles, 1);
    assert.equal(stats.wins, 1);
    assert.equal(stats.kills, 2);
    assert.equal(stats.updatedAt, 1);
  });

  it('非法存档数值清洗：负数 / 小数 / NaN / 场次小于结果之和', () => {
    const parsed = parseCareerStats(
      JSON.stringify({
        battles: 1,
        wins: 3,
        losses: -2,
        draws: 2.9,
        kills: -5,
        bestWinStreak: Number.NaN,
        currentWinStreak: '9',
        updatedAt: 'yesterday',
      }),
    );
    assert.equal(parsed.battles, 5); // 至少等于 wins + draws
    assert.equal(parsed.wins, 3);
    assert.equal(parsed.losses, 0);
    assert.equal(parsed.draws, 2);
    assert.equal(parsed.kills, 0);
    assert.equal(parsed.bestWinStreak, 0);
    assert.equal(parsed.currentWinStreak, 0);
    assert.equal(parsed.updatedAt, 0);
  });

  it('单局击毁数非法时按 0 处理', () => {
    const stats = applyBattleResult(emptyCareerStats(), { winner: 'player', kills: Number.NaN });
    assert.equal(stats.kills, 0);
    const negative = applyBattleResult(emptyCareerStats(), { winner: 'enemy', kills: -8 });
    assert.equal(negative.kills, 0);
  });
});