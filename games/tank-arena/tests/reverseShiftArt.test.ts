import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveReverseShiftVisual } from '../src/chassis/reverseShiftArt';

describe('反向换挡顿挫美术：轻微、确定、方向正确', () => {
  it('不在顿挫中时不产生任何整车变换或扬尘', () => {
    assert.equal(resolveReverseShiftVisual(undefined, 0, 32), null);
    assert.equal(resolveReverseShiftVisual(null, 0, 32), null);
  });

  it('制动阶段沿原行驶方向短促前冲并轻微压缩，结束后回正', () => {
    // 前进中换倒车：原行驶方向为 +X
    const peak = resolveReverseShiftVisual({ phase: 'brake', elapsed: 0.08, command: -1 }, 0, 32);
    assert(peak);
    assert(peak.offsetX > 0, '车体应向原前进方向前冲');
    assert(Math.abs(peak.offsetY) < 1e-9);
    assert(peak.offsetX <= 32 * 0.06, `前冲幅度必须保持轻微，实际 ${peak.offsetX.toFixed(2)}px`);
    assert(peak.squash < 1 && peak.squash > 0.98, '车体只允许非常轻微的纵轴压缩');
    assert(peak.dust > 0, '制动阶段应带轻微扬尘');

    const done = resolveReverseShiftVisual({ phase: 'brake', elapsed: 0.16, command: -1 }, 0, 32);
    assert(done);
    assert(Math.abs(done.offsetX) < 1e-9, '顿挫结束应回到原位');
    assert(Math.abs(done.squash - 1) < 1e-9, '顿挫结束应完全恢复形状');
  });

  it('停稳阶段向新方向轻微回弹，方向随车体朝向旋转', () => {
    // 倒车中换前进（新给油方向 +1），车头朝世界 +Y：回弹应落在 +Y
    const v = resolveReverseShiftVisual({ phase: 'pause', elapsed: 0.06, command: 1 }, Math.PI / 2, 32);
    assert(v);
    assert(Math.abs(v.offsetX) < 1e-9);
    assert(v.offsetY > 0, '回弹方向应为新前进方向（车头方向）');
    assert(v.offsetY <= 32 * 0.04, '回弹幅度必须保持轻微');
    assert(v.dust >= 0 && v.dust <= 0.4);
  });

  it('同一输入完全确定，像素尺度等比缩放', () => {
    const a = resolveReverseShiftVisual({ phase: 'brake', elapsed: 0.05, command: 1 }, 0.7, 32);
    const b = resolveReverseShiftVisual({ phase: 'brake', elapsed: 0.05, command: 1 }, 0.7, 32);
    assert.deepEqual(a, b);
    const c = resolveReverseShiftVisual({ phase: 'brake', elapsed: 0.05, command: 1 }, 0.7, 64);
    assert(a && c);
    assert(Math.abs(c.offsetX - a.offsetX * 2) < 1e-9);
    assert(Math.abs(c.offsetY - a.offsetY * 2) < 1e-9);
  });
});