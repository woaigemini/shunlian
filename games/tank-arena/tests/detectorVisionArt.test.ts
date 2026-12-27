/**
 * 探测视野「建模视图」美术自动化测试（Node 环境，无 DOM / Canvas 依赖）：
 * 1. 墙体包围盒：胶囊 / 圆 / 矩形三种几何的视口裁剪边界正确；
 * 2. 建模视图色板与绘制 API：世界网格底片、三类墙体线框、
 *    单位轮廓、星、炮弹、HUD 均可执行；
 * 3. 确定性：同一时间 / 参数的绘制调用序列一致；
 * 4. 模块边界：只依赖地图只读几何与探测器特效色板，不引用 GameSim / DOM / 随机源；
 * 5. GameApp 接入：探测视野使用 drawDetectorVisionWorld / drawDetectorVisionHud，
 *    不再使用中央圆形战术屏。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_VISION_PALETTE,
  detectorVisionWallBounds,
  paintDetectorVisionBackdrop,
  paintDetectorVisionHud,
  paintDetectorVisionShell,
  paintDetectorVisionStar,
  paintDetectorVisionUnit,
  paintDetectorVisionWall,
} from '../src/detectorArt/detectorVisionArt';
import type { MapWall } from '../src/mapModel';

const root = process.cwd();

function fakeCanvasContext(): { ctx: CanvasRenderingContext2D; calls: string[] } {
  const calls: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    lineDashOffset: 0,
    shadowBlur: 0,
    shadowColor: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    font: '',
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
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    fillRect: () => calls.push('fillRect'),
    strokeRect: () => calls.push('strokeRect'),
    fillText: () => calls.push('fillText'),
    measureText: () => ({ width: 24 }),
    setLineDash: () => calls.push('setLineDash'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

const capsule: MapWall = {
  id: 'capsule-1',
  wallId: 1,
  shape: 'capsule',
  x1: 10,
  y1: 20,
  x2: 30,
  y2: 20,
  thickness: 4,
};
const circle: MapWall = { id: 'circle-1', wallId: 2, shape: 'circle', x: 50, y: 50, radius: 6 };
const rect: MapWall = { id: 'rect-1', wallId: 3, shape: 'rect', x: 70, y: 30, w: 12, h: 8, rotationDeg: 15 };

describe('探测视野建模视图美术', () => {
  it('墙体包围盒：胶囊 / 圆 / 矩形均可用于视口裁剪', () => {
    const cap = detectorVisionWallBounds(capsule);
    assert.deepEqual(cap, { minX: 8, minY: 18, maxX: 32, maxY: 22 });
    const cir = detectorVisionWallBounds(circle);
    assert.deepEqual(cir, { minX: 44, minY: 44, maxX: 56, maxY: 56 });
    const rc = detectorVisionWallBounds(rect);
    assert.deepEqual(rc, { minX: 70, minY: 30, maxX: 82, maxY: 38 });
  });

  it('色板包含建模视图所需的网格 / 墙体 / 单位 / 星 / 文字色', () => {
    const colors = [
      'backdrop',
      'gridMinor',
      'gridMajor',
      'wallPlayer',
      'wallEnemy',
      'wallNeutral',
      'unitPlayer',
      'unitEnemy',
      'base',
      'star',
      'shell',
      'text',
    ] as const;
    for (const key of colors) {
      assert.match(DETECTOR_VISION_PALETTE[key], /^#[0-9A-F]{6}$/);
    }
    assert.notEqual(DETECTOR_VISION_PALETTE.unitPlayer, DETECTOR_VISION_PALETTE.unitEnemy);
  });

  it('世界建模底片 / 三类墙体 / 单位 / 星 / 炮弹 / HUD 绘制 API 均可执行', () => {
    const { ctx, calls } = fakeCanvasContext();
    paintDetectorVisionBackdrop(ctx, {
      minX: -20,
      minY: -10,
      maxX: 100,
      maxY: 90,
      gridStep: 5,
      time: 1.2,
    });
    paintDetectorVisionWall(ctx, { wall: capsule, color: DETECTOR_VISION_PALETTE.wallPlayer });
    paintDetectorVisionWall(ctx, { wall: circle, color: DETECTOR_VISION_PALETTE.wallEnemy });
    paintDetectorVisionWall(ctx, { wall: rect, color: DETECTOR_VISION_PALETTE.wallNeutral });
    paintDetectorVisionUnit(ctx, {
      x: 100,
      y: 100,
      radiusPx: 24,
      angle: 0.4,
      turretAngle: 0.2,
      color: DETECTOR_VISION_PALETTE.unitPlayer,
      label: 'YOU',
      time: 1.2,
      seed: 1,
    });
    paintDetectorVisionStar(ctx, { x: 20, y: 30, radiusPx: 18, time: 1.2 });
    paintDetectorVisionShell(ctx, { x: 50, y: 40, vx: 2, vy: 1, time: 1.2 });
    paintDetectorVisionHud(ctx, {
      viewW: 960,
      viewH: 600,
      kind: 'infrared',
      phase: 'active',
      statusText: '探测中 1.4s · 接触 2',
      contacts: 2,
      time: 1.2,
      visionKey: 'V',
      detectorKey: 'F',
    });
    assert.ok(calls.includes('fillRect'));
    assert.ok(calls.includes('strokeRect'));
    assert.ok(calls.includes('fillText'));
    assert.ok(calls.includes('arc'));
    assert.ok(calls.filter((c) => c === 'save').length >= 8);
    assert.ok(calls.filter((c) => c === 'restore').length >= 8);
  });

  it('同一参数重复调用产生相同调用序列（确定性）', () => {
    const a = fakeCanvasContext();
    const b = fakeCanvasContext();
    const draw = (ctx: CanvasRenderingContext2D): void => {
      paintDetectorVisionBackdrop(ctx, { minX: 0, minY: 0, maxX: 60, maxY: 60, gridStep: 5, time: 2.5 });
      paintDetectorVisionUnit(ctx, {
        x: 30,
        y: 30,
        radiusPx: 16,
        angle: 1,
        turretAngle: 0.5,
        color: DETECTOR_VISION_PALETTE.unitEnemy,
        time: 2.5,
        seed: 7,
      });
    };
    draw(a.ctx);
    draw(b.ctx);
    assert.deepEqual(a.calls, b.calls);
  });

  it('模块边界：只依赖地图只读几何与探测器特效色板，不引用 GameSim / DOM / 随机源', () => {
    const code = fs.readFileSync(path.join(root, 'src', 'detectorArt', 'detectorVisionArt.ts'), 'utf8');
    const imports = [...code.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(imports)].sort(), ['./detectorFxArtModel', '../mapModel'].sort());
    assert.equal(/\b(document|window)\./.test(code), false);
    assert.equal(/Math\.random/.test(code), false);
    assert.ok(!code.includes('GameSim'));
  });

  it('GameApp 接入：世界层建模视图 + 屏幕层 HUD，不再使用中央圆形战术屏', () => {
    const code = fs.readFileSync(path.join(root, 'src', 'game', 'GameApp.ts'), 'utf8');
    assert.ok(code.includes('drawDetectorVisionWorld(ctx)'), '世界层应绘制建模视图');
    assert.ok(code.includes('drawDetectorVisionHud(ctx)'), '屏幕层应绘制建模视图 HUD');
    assert.ok(code.includes('paintDetectorVisionBackdrop'), '应使用建模视图底片');
    assert.ok(code.includes('paintDetectorVisionWall'), '应使用墙体线框');
    assert.ok(code.includes('paintDetectorVisionUnit'), '应使用单位线框');
    assert.ok(!code.includes('paintDetectorScope'), '不应再使用中央圆形战术屏');
    assert.ok(!code.includes('this.drawDetectorFx(ctx)'), '普通视角不应围绕坦克绘制扫描');
  });
});