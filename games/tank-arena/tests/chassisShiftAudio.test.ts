import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHASSIS_ACTION_LABELS,
  CHASSIS_ACTION_SOUNDS,
  CHASSIS_SOUND_SPECS,
  renderChassisAction,
} from '../src/chassis/chassisAudio';

const IDS = ['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'] as const;

describe('底盘反向换挡音效', () => {
  it('动作清单包含反向换挡，且四类底盘都有独立的短促时长', () => {
    assert(CHASSIS_ACTION_SOUNDS.includes('shift'));
    assert.equal(CHASSIS_ACTION_LABELS.shift, '反向换挡');
    for (const id of IDS) {
      const durations = CHASSIS_SOUND_SPECS[id].actionDurations;
      assert(durations.shift > 0.3, `${id} 换挡音效应有可感知时长`);
      assert(durations.shift < durations.bump, `${id} 换挡应比越障冲击更短促`);
    }
  });

  it('四类底盘的换挡音效可确定性渲染：时长匹配、非静音、无 NaN 与削波', () => {
    for (const id of IDS) {
      const a = renderChassisAction(id, 'shift');
      const b = renderChassisAction(id, 'shift');
      assert.equal(a.sampleRate, 44100);
      assert(Math.abs(a.duration - CHASSIS_SOUND_SPECS[id].actionDurations.shift) < 1e-9, `${id} 时长应匹配动作规格`);
      let peak = 0;
      let energy = 0;
      for (let i = 0; i < a.left.length; i += 1) {
        const l = a.left[i]!;
        const r = a.right[i]!;
        assert(Number.isFinite(l) && Number.isFinite(r), `${id} 不应产生 NaN/Infinity`);
        peak = Math.max(peak, Math.abs(l), Math.abs(r));
        energy += l * l + r * r;
      }
      assert(peak > 0.2, `${id} 换挡音效应能被听到，实际 peak=${peak}`);
      assert(peak <= 1, `${id} 换挡音效不应削波，实际 peak=${peak}`);
      assert(energy > 0);
      // 纯确定性渲染：同一参数两次逐采样一致
      assert.deepEqual(a.left, b.left);
      assert.deepEqual(a.right, b.right);
    }
  });
});