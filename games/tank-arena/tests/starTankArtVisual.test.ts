/**
 * 坦克星阶外观美术测试（Node 环境，无 DOM / Canvas 依赖）：
 * - 星阶地面光环 / 车体星徽的层级与超载叠加；
 * - 升星演出与超载演出的绘制入口；
 * - 车体半长 / 半宽换算；
 * - 模块边界（贴图层只依赖星美术模型与星体绘制）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STAR_TANK_ART,
  STAR_TANK_BADGE_SAFE_RADIUS,
  paintStarAscensionFx,
  paintStarTankGroundAura,
  paintStarTankOverlay,
  starTankHullMetrics,
} from '../src/starArt/starTankArt';
import { STAR_ART_MODEL } from '../src/starArt/starArtModel';
import { paintStarBody } from '../src/starArt/starArtTexture';

/** 极简 Canvas 2D 假上下文（记录调用；渐变为可 addColorStop 的桩对象） */
function fakeCanvasContext(): { ctx: CanvasRenderingContext2D; calls: string[] } {
  const calls: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineDashOffset: 0,
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    translate: () => calls.push('translate'),
    rotate: () => calls.push('rotate'),
    scale: () => calls.push('scale'),
    beginPath: () => calls.push('beginPath'),
    closePath: () => calls.push('closePath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    arc: () => calls.push('arc'),
    ellipse: () => calls.push('ellipse'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    fillRect: () => calls.push('fillRect'),
    clip: () => calls.push('clip'),
    setLineDash: () => calls.push('setLineDash'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const BASE = {
  centerX: 240,
  centerY: 240,
  hullHalfLength: 48,
  hullHalfWidth: 25,
  hullAngle: 0.3,
  time: 12.4,
};

describe('坦克星阶外观美术', () => {
  it('外观规则与车体尺寸换算：最高 3 星，半长 / 半宽安全兜底', () => {
    assert.equal(STAR_TANK_ART.maxLevel, 3);
    assert.ok(STAR_TANK_ART.auraLengthScale > 1);
    assert.ok(STAR_TANK_ART.auraWidthScale > 1);
    assert.ok(STAR_TANK_ART.badgeRadiusPerLevel > 0);
    assert.ok(STAR_TANK_ART.ascensionLife > 0.5);
    assert.ok(STAR_TANK_ART.overdriveLife > 0);
    const metrics = starTankHullMetrics(120, 70);
    assert.deepEqual(metrics, { hullHalfLength: 60, hullHalfWidth: 35 });
    assert.deepEqual(starTankHullMetrics(0, -2), { hullHalfLength: 1, hullHalfWidth: 1 });
    assert.equal(STAR_TANK_BADGE_SAFE_RADIUS, STAR_ART_MODEL.safeRadius);
  });

  it('星阶越高地面光环与车体星徽层级越多；0 星无星阶外观，超载会额外增强', () => {
    const empty = fakeCanvasContext();
    paintStarTankGroundAura(empty.ctx, { ...BASE, level: 0, overdrive: false });
    paintStarTankOverlay(empty.ctx, { ...BASE, level: 0, overdrive: false });
    assert.equal(empty.calls.length, 0, '0 星且未超载时不应绘制星阶外观');

    const one = fakeCanvasContext();
    paintStarTankGroundAura(one.ctx, { ...BASE, level: 1 });
    paintStarTankOverlay(one.ctx, { ...BASE, level: 1 });

    const three = fakeCanvasContext();
    paintStarTankGroundAura(three.ctx, { ...BASE, level: 3 });
    paintStarTankOverlay(three.ctx, { ...BASE, level: 3 });

    const overdrive = fakeCanvasContext();
    paintStarTankGroundAura(overdrive.ctx, { ...BASE, level: 3, overdrive: true });
    paintStarTankOverlay(overdrive.ctx, { ...BASE, level: 3, overdrive: true });

    assert.ok(three.calls.length > one.calls.length, '3 星外观应比 1 星更丰富');
    assert.ok(overdrive.calls.length > three.calls.length, '超载应叠加额外光环 / 流光');
    assert.ok(three.calls.filter((c) => c === 'ellipse').length >= 8, '3 星应有多层椭圆星环');
    assert.ok(three.calls.filter((c) => c === 'fill').length >= 3, '3 星应有三枚星徽填充');
  });

  it('升星演出：进度越推进绘制越收敛；超载演出可单独绘制', () => {
    const early = fakeCanvasContext();
    paintStarAscensionFx(early.ctx, { ...BASE, progress: 0.1, level: 1, time: 3 });
    const middle = fakeCanvasContext();
    paintStarAscensionFx(middle.ctx, { ...BASE, progress: 0.55, level: 3, time: 3 });
    const late = fakeCanvasContext();
    paintStarAscensionFx(late.ctx, { ...BASE, progress: 0.99, level: 3, time: 3 });
    assert.ok(early.calls.length > 0);
    assert.ok(middle.calls.length > early.calls.length, '3 星升星演出应比 1 星更丰富');
    assert.ok(late.calls.length > 0);

    const overdrive = fakeCanvasContext();
    paintStarAscensionFx(overdrive.ctx, { ...BASE, progress: 0.35, level: 3, time: 3, overdrive: true });
    assert.ok(overdrive.calls.includes('ellipse'));
    assert.ok(overdrive.calls.includes('fill'));
  });

  it('星体绘制入口可直接复用，且不依赖 DOM', () => {
    const { ctx, calls } = fakeCanvasContext();
    paintStarBody(ctx, { centerX: 200, centerY: 200, radiusPx: 8, time: 4.2, seed: 1.5 });
    assert.ok(calls.filter((c) => c === 'fill').length >= 3, '星体应绘制多个面');
    assert.ok(calls.includes('clip'), '星体主面应绘制移动高光');
  });

  it('模块边界：坦克星阶美术只引用星美术模型 / 星体绘制，不含随机源', () => {
    const root = process.cwd();
    const src = fs.readFileSync(path.join(root, 'src/starArt/starTankArt.ts'), 'utf8');
    const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['./starArtModel', './starArtTexture']);
    assert.ok(!/Math\.random/.test(src), '坦克星阶美术不应使用随机源');
    assert.ok(!/document|window/.test(src), '坦克星阶美术不应依赖 DOM');
  });
});