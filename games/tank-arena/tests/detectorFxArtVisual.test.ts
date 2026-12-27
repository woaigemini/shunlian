/**
 * 探测器扫描 / 接触 / 击毁 / HUD 美术自动化测试（Node 环境，无 DOM / Canvas 依赖）：
 * 1. 两种探测器档案：红外暖橙 / 雷达冷青，扫描参数与探测器规格标定一致；
 * 2. 接触语义样式：星 = 金色四角星、基地 = 橙色六边形、
 *    敌 = 玫红、友 = 天蓝、未知 = 琥珀；
 * 3. 确定性粒子 / 碎片：同 seed 逐帧一致、不同 seed 不同；
 * 4. HUD 状态环分支：active / cooldown / ready / destroyed 的进度与模式；
 * 5. 用假 Canvas 上下文实际执行 6 个绘制 API，覆盖红外/雷达、探测中/待机、
 *    四种接触形状、击毁前/后、四种 HUD 状态与探测视野战术屏；
 * 6. 模块边界：模型层零 DOM / 零随机源，贴图层只引用本目录模型与探测器类型；
 * 7. GameApp 接入：扫描幕、圆波、接触、击毁爆闪与 HUD 状态环均使用本模块。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_FX_MODEL,
  DETECTOR_FX_PALETTE,
  DETECTOR_FX_PROFILES,
  DETECTOR_SCOPE_MODEL,
  detectorContactStyle,
  detectorFxDebris,
  detectorFxProfile,
  detectorFxPulse,
  detectorFxSparks,
  detectorPhaseGlow,
  detectorScopeStatusText,
  detectorWheelArc,
} from '../src/detectorArt/detectorFxArtModel';
import {
  paintDetectorContact,
  paintDetectorDestroyBurst,
  paintDetectorScope,
  paintDetectorWheel,
  paintInfraredSweep,
  paintRadarSweep,
} from '../src/detectorArt/detectorFxArtTexture';
import { INFRARED_DETECTOR_SPEC, RADAR_DETECTOR_SPEC } from '../src/turret/detector';

const root = process.cwd();
const HEX_RE = /^#[0-9A-F]{6}$/;

/** 极简 Canvas 2D 假上下文：记录调用并返回可 addColorStop 的渐变对象 */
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
    fillText: () => calls.push('fillText'),
    measureText: () => ({ width: 24 }),
    setLineDash: () => calls.push('setLineDash'),
    clip: () => calls.push('clip'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('探测器扫描 / 接触 / 击毁 / HUD 美术', () => {
  it('两种探测器档案齐全：红外暖橙、雷达冷青，扫描参数与规格一致', () => {
    assert.deepEqual(Object.keys(DETECTOR_FX_PROFILES).sort(), ['infrared', 'radar']);
    const ir = detectorFxProfile('infrared');
    const radar = detectorFxProfile('radar');
    assert.equal(ir.kind, 'infrared');
    assert.equal(radar.kind, 'radar');
    assert.match(ir.accent, HEX_RE);
    assert.match(radar.accent, HEX_RE);
    assert.equal(ir.accent, DETECTOR_FX_PALETTE.irAccent);
    assert.equal(radar.accent, DETECTOR_FX_PALETTE.radarAccent);
    assert.ok(ir.beamGlowWidth > 0 && ir.beamCoreWidth > 0);
    assert.equal(radar.beamGlowWidth, 0);
    assert.ok(ir.contactRadius > radar.contactRadius, '红外精确锁定框应比雷达小圆点更大更醒目');
    assert.equal(DETECTOR_FX_MODEL.infraredRangeCells, INFRARED_DETECTOR_SPEC.range);
    assert.equal(DETECTOR_FX_MODEL.radarRangeCells, RADAR_DETECTOR_SPEC.range);
    assert.equal(DETECTOR_FX_MODEL.radarRangeRingStepCells, RADAR_DETECTOR_SPEC.rangeStep);
    assert.equal(DETECTOR_FX_MODEL.wheelTickCount, 20);
    assert.ok(DETECTOR_FX_MODEL.destroyLife > 0 && DETECTOR_FX_MODEL.destroyLife < 2);
    assert.equal(DETECTOR_SCOPE_MODEL.bezelTickCount, 24);
    assert.ok(DETECTOR_SCOPE_MODEL.contentScale > 0.8 && DETECTOR_SCOPE_MODEL.contentScale < 1);
    assert.equal(detectorScopeStatusText('active', 1.25, 0, 2), '探测中 1.3s · 接触 2');
    assert.equal(detectorScopeStatusText('ready', 0, 0, 0), '待机 · 接触 0');
  });

  it('接触语义样式：星 = 金色四角星；基地 = 橙色六边形；敌 / 友 / 未知分色', () => {
    const star = detectorContactStyle('star', 'neutral', 'radar');
    assert.equal(star.shape, 'star');
    assert.equal(star.color, DETECTOR_FX_PALETTE.contactNeutral);
    assert.equal(star.neutralResource, true);

    const base = detectorContactStyle('base', 'enemy', 'radar');
    assert.equal(base.shape, 'hex');
    assert.equal(base.color, DETECTOR_FX_PALETTE.contactBase);

    assert.equal(detectorContactStyle('vehicle', 'enemy', 'infrared').color, DETECTOR_FX_PALETTE.contactEnemy);
    assert.equal(detectorContactStyle('vehicle', 'friendly', 'radar').color, DETECTOR_FX_PALETTE.contactFriendly);
    assert.equal(detectorContactStyle('vehicle', 'unknown', 'infrared').color, DETECTOR_FX_PALETTE.contactUnknown);
    assert.equal(detectorContactStyle('vehicle', 'unknown', 'infrared').shape, 'bracket');
    assert.equal(detectorContactStyle('vehicle', 'enemy', 'radar').shape, 'dot');
  });

  it('确定性粒子 / 碎片：同 seed 一致、不同 seed 不同，尺寸与角度在合理范围', () => {
    const a = detectorFxDebris('infrared', 42);
    const b = detectorFxDebris('infrared', 42);
    const c = detectorFxDebris('infrared', 43);
    assert.equal(a.length, DETECTOR_FX_MODEL.destroyDebrisCount);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, c);
    for (const d of a) {
      assert.ok(d.angle >= 0 && d.angle <= Math.PI * 2 + 1);
      assert.ok(d.distance > 0 && d.distance < 100);
      assert.ok(d.size > 0 && d.size < 10);
      assert.ok(d.alpha > 0 && d.alpha <= 1);
    }
    const s = detectorFxSparks('radar', 9);
    assert.equal(s.length, DETECTOR_FX_MODEL.destroySparkCount);
    assert.deepEqual(detectorFxSparks('radar', 9), s);
    for (const spark of s) assert.ok(spark.length > 0 && spark.width > 0);

    const p1 = detectorFxPulse(1.2, 3);
    assert.equal(p1, detectorFxPulse(1.2, 3));
    assert.ok(p1 >= 0 && p1 <= 1);
    assert.equal(detectorPhaseGlow('active'), 1);
    assert.ok(detectorPhaseGlow('cooldown') < detectorPhaseGlow('ready'));
  });

  it('HUD 状态环分支：active 剩余时间 / cooldown 进度 / ready 满环 / destroyed 零环', () => {
    const active = detectorWheelArc('active', 1.25, 2.5, 0, 4.5);
    assert.equal(active.mode, 'active');
    assert.equal(active.progress, 0.5);
    const cooldown = detectorWheelArc('cooldown', 0, 2.5, 2.25, 4.5);
    assert.equal(cooldown.mode, 'cooldown');
    assert.equal(cooldown.progress, 0.5);
    const ready = detectorWheelArc('ready', 0, 2.5, 0, 4.5);
    assert.equal(ready.mode, 'ready');
    assert.equal(ready.progress, 1);
    const destroyed = detectorWheelArc('ready', 0, 2.5, 0, 4.5, true);
    assert.equal(destroyed.mode, 'destroyed');
    assert.equal(destroyed.progress, 0);
  });

  it('6 个绘制 API 可执行：红外/雷达扫描、接触、击毁、HUD、探测视野', () => {
    const { ctx, calls } = fakeCanvasContext();

    paintInfraredSweep(ctx, {
      centerX: 100,
      centerY: 100,
      rangePx: 800,
      centerAngle: 0,
      beamAngle: 0.2,
      halfAngleDeg: 30,
      active: true,
      glow: 1,
      time: 1.2,
      seed: 7,
    });
    paintInfraredSweep(ctx, {
      centerX: 100,
      centerY: 100,
      rangePx: 800,
      centerAngle: 0,
      beamAngle: 0,
      halfAngleDeg: 30,
      active: false,
      glow: 0.42,
      time: 0,
      seed: 7,
    });
    paintRadarSweep(ctx, {
      centerX: 100,
      centerY: 100,
      maxRangePx: 600,
      waveRadiusPx: 240,
      rangeStepPx: 40,
      active: true,
      glow: 1,
      time: 1.2,
      seed: 7,
    });
    paintRadarSweep(ctx, {
      centerX: 100,
      centerY: 100,
      maxRangePx: 600,
      waveRadiusPx: 0,
      rangeStepPx: 40,
      active: false,
      glow: 0.26,
      time: 1.2,
      seed: 7,
    });

    paintDetectorContact(ctx, {
      x: 300,
      y: 100,
      kind: 'infrared',
      targetClass: 'vehicle',
      iff: 'unknown',
      errorRadiusPx: 0,
      targetHeading: 0.4,
      originX: 100,
      originY: 100,
      time: 1,
      seed: 3,
    });
    paintDetectorContact(ctx, {
      x: 300,
      y: 100,
      kind: 'radar',
      targetClass: 'star',
      iff: 'neutral',
      errorRadiusPx: 80,
      time: 1,
      seed: 3,
    });
    paintDetectorContact(ctx, {
      x: 300,
      y: 100,
      kind: 'radar',
      targetClass: 'base',
      iff: 'enemy',
      errorRadiusPx: 40,
      time: 1,
      seed: 3,
    });
    paintDetectorContact(ctx, {
      x: 300,
      y: 100,
      kind: 'radar',
      targetClass: 'vehicle',
      iff: 'enemy',
      errorRadiusPx: 20,
      time: 1,
      seed: 3,
    });

    paintDetectorDestroyBurst(ctx, { x: 200, y: 200, kind: 'infrared', progress: 0.28, scale: 1.2, seed: 9 });
    paintDetectorDestroyBurst(ctx, { x: 200, y: 200, kind: 'radar', progress: 0.9, scale: 1.2, seed: 9 });

    const wheelBase = {
      x: 100,
      y: 100,
      kind: 'radar' as const,
      maxActiveTime: 2.5,
      cooldown: 4.5,
      contacts: 2,
      time: 1.2,
    };
    paintDetectorWheel(ctx, { ...wheelBase, phase: 'active', activeLeft: 1.2, cooldownLeft: 0 });
    paintDetectorWheel(ctx, { ...wheelBase, phase: 'cooldown', activeLeft: 0, cooldownLeft: 2.2 });
    paintDetectorWheel(ctx, { ...wheelBase, phase: 'ready', activeLeft: 0, cooldownLeft: 0 });
    paintDetectorWheel(ctx, { ...wheelBase, phase: 'ready', activeLeft: 0, cooldownLeft: 0, destroyed: true });

    // 探测视野战术屏（红外 / 雷达各一次，含接触与状态文字）
    paintDetectorScope(ctx, {
      centerX: 480,
      centerY: 300,
      radius: 220,
      kind: 'infrared',
      phase: 'active',
      time: 1.2,
      seed: 9,
      platformAngle: 0.2,
      beamAngle: 0.35,
      halfAngleDeg: 30,
      waveRadiusCells: 0,
      rangeStepCells: 4,
      maxRangeCells: 80,
      originX: 100,
      originY: 100,
      contacts: [
        {
          x: 140,
          y: 100,
          kind: 'infrared',
          targetClass: 'vehicle',
          iff: 'unknown',
          errorRadius: 0,
          targetHeading: 0.4,
        },
        {
          x: 120,
          y: 130,
          kind: 'infrared',
          targetClass: 'star',
          iff: 'neutral',
          errorRadius: 0,
        },
      ],
      screenWidth: 960,
      screenHeight: 600,
      statusText: '探测中 1.4s · 接触 2',
      hintText: 'V 关闭 · F 探测',
    });
    paintDetectorScope(ctx, {
      centerX: 480,
      centerY: 300,
      radius: 220,
      kind: 'radar',
      phase: 'ready',
      time: 0,
      seed: 9,
      platformAngle: 0,
      beamAngle: null,
      halfAngleDeg: 30,
      waveRadiusCells: 0,
      rangeStepCells: 4,
      maxRangeCells: 60,
      originX: 100,
      originY: 100,
      contacts: [],
      screenWidth: 960,
      screenHeight: 600,
      statusText: '待机 · 接触 0',
      hintText: 'V 关闭 · F 探测',
    });

    assert.ok(calls.filter((c) => c === 'save').length > 10);
    assert.ok(calls.filter((c) => c === 'restore').length > 10);
    assert.ok(calls.includes('arc'));
    assert.ok(calls.includes('fill'));
    assert.ok(calls.includes('stroke'));
    assert.ok(calls.includes('fillText'));
    assert.ok(calls.includes('clip'));
  });

  it('模块边界：模型层零 DOM / 零随机源，贴图层只引用本目录模型与探测器类型', () => {
    const modelCode = fs.readFileSync(path.join(root, 'src', 'detectorArt', 'detectorFxArtModel.ts'), 'utf8');
    const modelImports = [...modelCode.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(
      [...new Set(modelImports)].sort(),
      ['./detectorArtModel', '../turret/detector'].sort(),
      '模型层只应依赖器件色板与探测器类型',
    );
    assert.equal(/\b(document|window)\./.test(modelCode), false, '模型层不应操作 DOM');
    assert.equal(/Math\.random/.test(modelCode), false, '模型层不应使用随机源');

    const textureCode = fs.readFileSync(path.join(root, 'src', 'detectorArt', 'detectorFxArtTexture.ts'), 'utf8');
    const textureImports = [...textureCode.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(
      [...new Set(textureImports)].sort(),
      ['./detectorFxArtModel', '../turret/detector'].sort(),
      '贴图层只应引用本目录模型与探测器类型',
    );
    assert.equal(/Math\.random/.test(textureCode), false, '贴图层不应使用随机源');

    const indexCode = fs.readFileSync(path.join(root, 'src', 'detectorArt', 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './detectorFxArtModel'"));
    assert.ok(indexCode.includes("export * from './detectorFxArtTexture'"));
  });

  it('GameApp 接入：建模视图 / 击毁爆闪 / HUD 状态环均使用本模块', () => {
    const code = fs.readFileSync(path.join(root, 'src', 'game', 'GameApp.ts'), 'utf8');
    for (const symbol of [
      'paintDetectorVisionBackdrop',
      'paintDetectorVisionHud',
      'paintDetectorDestroyBurst',
      'paintDetectorWheel',
      'detectorBursts',
      'detectorVisionOpen',
    ]) {
      assert.ok(code.includes(symbol), `GameApp 应接入 ${symbol}`);
    }
    assert.ok(code.includes('drawDetectorVisionWorld(ctx)'), '世界层应绘制建模视图');
    assert.ok(code.includes('drawDetectorVisionHud(ctx)'), '屏幕层应绘制建模视图 HUD');
    assert.ok(!code.includes('paintDetectorScope'), '探测视野不再使用中央圆形战术屏');
    assert.ok(!code.includes('this.drawDetectorFx(ctx)'), '普通战斗视角不应再围绕坦克绘制扫描');
  });
});