/**
 * 车库选择栏音效测试：
 * - 五个音效 ID 的元数据完整且唯一；
 * - 纯合成渲染输出长度、声道、峰值与确定性；
 * - 不依赖外部音频文件 / 音频资源。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  GARAGE_SELECT_SFX_META,
  GARAGE_SELECT_SFX_SAMPLE_RATE,
  renderGarageSelectSfx,
} from '../src/game/garageSelectAudio';

describe('车库选择栏音效 · 合成渲染', () => {
  it('音效元数据唯一且时长正数', () => {
    const ids = new Set(GARAGE_SELECT_SFX_META.map((item) => item.id));
    assert.equal(ids.size, GARAGE_SELECT_SFX_META.length);
    for (const meta of GARAGE_SELECT_SFX_META) {
      assert.ok(meta.duration > 0);
      assert.ok(meta.name.length > 0);
      assert.ok(meta.usage.length > 0);
    }
  });

  it('每个音效都可渲染为双声道 PCM，峰值受控且不是静音', () => {
    for (const meta of GARAGE_SELECT_SFX_META) {
      const rendered = renderGarageSelectSfx(meta.id, GARAGE_SELECT_SFX_SAMPLE_RATE);
      const expected = Math.ceil(meta.duration * GARAGE_SELECT_SFX_SAMPLE_RATE);
      assert.equal(rendered.left.length, expected);
      assert.equal(rendered.right.length, expected);
      let peak = 0;
      for (let i = 0; i < rendered.left.length; i += 1) {
        const value = rendered.left[i]!;
        assert.ok(Number.isFinite(value));
        peak = Math.max(peak, Math.abs(value));
      }
      assert.ok(peak > 0.001, `${meta.id} 不应为静音`);
      assert.ok(peak <= 0.92, `${meta.id} 峰值超出限幅`);
    }
  });

  it('同一音效的合成结果确定性一致', () => {
    const first = renderGarageSelectSfx('confirm', 22050);
    const second = renderGarageSelectSfx('confirm', 22050);
    assert.deepEqual(Array.from(first.left.slice(0, 64)), Array.from(second.left.slice(0, 64)));
  });
});