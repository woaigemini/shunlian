/**
 * 复活可见性测试（联机 + 人机）：
 * - 本人复活：保留停机坪复活序列 / REDEPLOY 横幅；
 * - 对手 / AI / 队友复活：跳过视觉序列，只在本机玩家附近显示文字提醒；
 * - 车库补车同样遵循该规则。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const PROJECT_ROOT = process.cwd();

describe('复活可见性 · 联机与人机', () => {
  it('非本人复活只提醒，不绘制复活序列', () => {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/GameApp.ts'), 'utf8');
    assert.match(source, /const selfRespawn = ev\.owner === 'player'/);
    assert.match(source, /const noticeOnly = !selfRespawn/);
    assert.match(source, /if \(selfRespawn\) \{[\s\S]{0,600}this\.spawnSequences\.push/);
    assert.match(source, /this\.spawnBanner = \{ kind: 'respawn'/);
    assert.match(source, /const noticeLabel = isAllyRespawn \? '队友' : '对手'/);
    assert.match(source, /noticeLabel\}已复活/);
    assert.match(source, /noticeLabel\}车库补车/);
  });
});