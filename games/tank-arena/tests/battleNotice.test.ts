/**
 * 复活提醒美术 / 音效测试：
 * - 提醒卡透明度曲线与音效元数据；
 * - 敌方 / 队友提醒音效可确定性渲染且不是静音；
 * - GameApp 已接入提醒卡和提醒音效。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BATTLE_NOTICE_ART,
  BATTLE_NOTICE_SFX_META,
  battleNoticeAlpha,
  renderBattleNoticeSfx,
} from '../src/battleNotice';

const PROJECT_ROOT = process.cwd();

describe('复活提醒 · 美术与音效', () => {
  it('提醒卡透明度在入场 / 离场边缘为 0，中段为 1', () => {
    assert.equal(battleNoticeAlpha(0, BATTLE_NOTICE_ART.life), 0);
    assert.equal(battleNoticeAlpha(BATTLE_NOTICE_ART.life, BATTLE_NOTICE_ART.life), 0);
    assert.equal(battleNoticeAlpha(BATTLE_NOTICE_ART.enterTime, BATTLE_NOTICE_ART.life), 1);
    assert.ok(battleNoticeAlpha(BATTLE_NOTICE_ART.life * 0.5, BATTLE_NOTICE_ART.life) > 0.9);
    assert.equal(BATTLE_NOTICE_ART.enemy, '#FBBF24');
    assert.equal(BATTLE_NOTICE_ART.ally, '#5EF1C0');
  });

  it('敌方 / 队友提醒音效渲染为可播放 PCM', () => {
    assert.equal(BATTLE_NOTICE_SFX_META.length, 2);
    for (const meta of BATTLE_NOTICE_SFX_META) {
      const rendered = renderBattleNoticeSfx(meta.id);
      assert.equal(rendered.left.length, Math.ceil(meta.duration * rendered.sampleRate));
      assert.equal(rendered.right.length, rendered.left.length);
      let peak = 0;
      for (const value of rendered.left) {
        assert.ok(Number.isFinite(value));
        peak = Math.max(peak, Math.abs(value));
      }
      assert.ok(peak > 0.001, `${meta.id} 不应静音`);
      assert.ok(peak <= 0.82, `${meta.id} 峰值超出限幅`);
    }
    assert.deepEqual(
      Array.from(renderBattleNoticeSfx('enemy').left.slice(0, 32)),
      Array.from(renderBattleNoticeSfx('enemy').left.slice(0, 32)),
    );
  });

  it('GameApp 已接入右上角提醒卡与本地提醒音效', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/GameApp.ts'), 'utf8');
    assert.match(source, /paintBattleNotice/);
    assert.match(source, /new BattleNoticeAudio/);
    assert.match(source, /this\.battleNotices\.push/);
    assert.match(source, /playBattleNoticeAudio/);
    assert.match(source, /drawBattleNotices/);
  });
});