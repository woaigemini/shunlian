/**
 * 星道具美术建模与绘制自动化测试（Node 环境，无 DOM / Canvas 依赖）：
 * 1. 母版 / 锚点 / 安全半径 / 色板；
 * 2. 星形轮廓与星形棱柱网格（20 顶点 / 12 面）的几何合法性；
 * 3. 伪 3D 旋转、透视投影、浮动 / 脉冲 / 轨道动画的纯函数性质；
 * 4. 用假 Canvas 上下文实际执行 paintStarPickup / paintStarPickupBurst，确保绘制 API 可调用；
 * 5. 模块边界：建模层零 import、贴图层只 import 本目录模型、无随机源。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STAR_ART_FACE_COUNT,
  STAR_ART_MODEL,
  STAR_ART_PALETTE,
  STAR_ART_TEXTURE_SCALE,
  STAR_ART_TEXTURE_SIZE,
  STAR_ART_VERTEX_COUNT,
  buildStarArtMesh,
  clampStarAlpha,
  normalizeStarVector,
  projectStarPoint,
  rotateStarPoint,
  starArtPerimeterPoints,
  starBobOffset,
  starOrbitAngle,
  starPulse,
  starSpinAngle,
} from '../src/starArt/starArtModel';
import { STAR_ART_TEXTURE_META, paintStarPickup, paintStarPickupBurst } from '../src/starArt/starArtTexture';
import { near } from './helpers/common';

const HEX_RE = /^#[0-9A-F]{6}$/;

/** 极简 Canvas 2D 假上下文：只记录调用并返回可 addColorStop 的渐变对象 */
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

describe('星道具美术建模与绘制', () => {
  it('母版与常量：64 × 64、锚点 (32,52)、4× 输出、安全半径 30', () => {
    assert.equal(STAR_ART_MODEL.masterSize, 64);
    assert.deepEqual([...STAR_ART_MODEL.anchor], [32, 52]);
    assert.equal(STAR_ART_TEXTURE_SIZE, 256);
    assert.equal(STAR_ART_TEXTURE_SCALE, 4);
    assert.equal(STAR_ART_MODEL.safeRadius, 30);
    assert.equal(STAR_ART_TEXTURE_META.masterSize, 64);
    assert.deepEqual(STAR_ART_TEXTURE_META.anchor, { x: 32, y: 52 });
    assert.equal(STAR_ART_TEXTURE_META.pixels, 256);
    assert.equal(STAR_ART_TEXTURE_META.scale, 4);

    const starColors = [STAR_ART_PALETTE.goldLight, STAR_ART_PALETTE.gold, STAR_ART_PALETTE.goldDeep];
    for (const color of starColors) assert.match(color, HEX_RE);
    assert.notEqual(STAR_ART_PALETTE.gold, STAR_ART_PALETTE.goldDeep);
    assert.ok(STAR_ART_MODEL.outerRadius > STAR_ART_MODEL.innerRadius);
    assert.ok(STAR_ART_MODEL.depth > 0);
    assert.ok(STAR_ART_MODEL.projectionDistance > STAR_ART_MODEL.outerRadius);
  });

  it('星形轮廓：10 个点、外尖角 / 内凹角交替、全部落在安全半径内', () => {
    const points = starArtPerimeterPoints();
    assert.equal(points.length, 10);
    assert.deepEqual(points.map((p) => Math.round(Math.hypot(p.x, p.y) * 100) / 100), [
      23, 9.8, 23, 9.8, 23, 9.8, 23, 9.8, 23, 9.8,
    ]);
    near(points[0].x, 0, 1e-9, '第一个尖角应在正上方');
    near(points[0].y, -STAR_ART_MODEL.outerRadius, 1e-9, '第一个尖角应在正上方');
    for (const p of points) {
      assert.ok(Math.hypot(p.x, p.y) <= STAR_ART_MODEL.outerRadius + 1e-9);
      assert.ok(Math.hypot(p.x, p.y) <= STAR_ART_MODEL.safeRadius);
    }
  });

  it('星形棱柱网格：20 顶点 / 12 面，前后主面法线正确，侧面法线朝外', () => {
    const mesh = buildStarArtMesh();
    assert.equal(mesh.vertices.length, STAR_ART_VERTEX_COUNT);
    assert.equal(mesh.faces.length, STAR_ART_FACE_COUNT);
    assert.equal(mesh.faces.filter((f) => f.kind === 'front').length, 1);
    assert.equal(mesh.faces.filter((f) => f.kind === 'back').length, 1);
    assert.equal(mesh.faces.filter((f) => f.kind === 'side').length, 10);

    for (const v of mesh.vertices) {
      assert.ok(Math.hypot(v.x, v.y) <= STAR_ART_MODEL.outerRadius + 1e-9);
      near(Math.abs(v.z), STAR_ART_MODEL.depth / 2, 1e-9);
    }
    for (const face of mesh.faces) {
      const n = normalizeStarVector(face.normal);
      near(Math.hypot(n.x, n.y, n.z), 1, 1e-9, `${face.kind} 法线应为单位向量`);
      assert.ok(face.indices.length === 4 || face.indices.length === 10);
    }
    const front = mesh.faces.find((f) => f.kind === 'front');
    const back = mesh.faces.find((f) => f.kind === 'back');
    assert.ok(front && Math.abs(front.normal.z - 1) < 1e-9);
    assert.ok(back && Math.abs(back.normal.z + 1) < 1e-9);
  });

  it('伪 3D 数学：Y 轴旋转保持长度、Z 轴透视缩放正确、角度函数连续可复现', () => {
    const p = { x: 1, y: 0, z: 0 };
    const rotated = rotateStarPoint(p, Math.PI / 2, 0);
    near(rotated.x, 0, 1e-9);
    near(rotated.z, -1, 1e-9);
    near(Math.hypot(rotated.x, rotated.y, rotated.z), 1, 1e-9, '旋转不应改变向量长度');

    const center = projectStarPoint({ x: 0, y: 0, z: 0 });
    near(center.scale, 1, 1e-9);
    near(center.x, 0, 1e-9);
    assert.ok(projectStarPoint({ x: 10, y: 0, z: 3 }).scale > 1, '靠近镜头的点应放大');
    assert.ok(projectStarPoint({ x: 10, y: 0, z: -3 }).scale < 1, '远离镜头的点应缩小');

    const spin = starSpinAngle(1.25, 3);
    near(starSpinAngle(1.25 + (Math.PI * 2) / STAR_ART_MODEL.spinSpeed, 3), spin + Math.PI * 2, 1e-9);
    assert.ok(Math.abs(starBobOffset(1.25, 3)) <= STAR_ART_MODEL.bobAmplitude + 1e-9);
    assert.ok(starPulse(0, 0) >= 0 && starPulse(0, 0) <= 1);
    assert.ok(starOrbitAngle(2, 0) > starOrbitAngle(1, 0));
    assert.equal(clampStarAlpha(-1), 0);
    assert.equal(clampStarAlpha(2), 1);
  });

  it('绘制 API 可执行：paintStarPickup 与拾取爆闪在假 Canvas 上完整走过所有绘制分支', () => {
    const { ctx: pickupCtx, calls: pickupCalls } = fakeCanvasContext();
    paintStarPickup(pickupCtx, { centerX: 120, centerY: 160, radiusPx: 18, time: 12.3, seed: 2, remaining: 5 });
    assert.ok(pickupCalls.filter((c) => c === 'arc').length >= 3, '应绘制地面环 / 光晕 / 光点');
    assert.ok(pickupCalls.filter((c) => c === 'ellipse').length >= 2, '应绘制轨道椭圆');
    assert.ok(pickupCalls.includes('clip'), '近面应有裁剪的移动高光');
    assert.ok(pickupCalls.filter((c) => c === 'fill').length >= 6, '星体应分成多个面填充');

    const { ctx: burstCtx, calls: burstCalls } = fakeCanvasContext();
    paintStarPickupBurst(burstCtx, { centerX: 120, centerY: 160, radiusPx: 28, progress: 0.45, seed: 1 });
    assert.ok(burstCalls.includes('arc'), '爆闪应绘制扩散圆');
    assert.ok(burstCalls.filter((c) => c === 'lineTo').length >= 8, '爆闪应绘制八道星芒');
  });

  it('模块边界：建模层零 import / 零 DOM；贴图层只引用本目录模型且不使用随机源', () => {
    const root = process.cwd();
    const modelSrc = fs.readFileSync(path.join(root, 'src/starArt/starArtModel.ts'), 'utf8');
    const textureSrc = fs.readFileSync(path.join(root, 'src/starArt/starArtTexture.ts'), 'utf8');
    assert.ok(!/^\s*import\s+/m.test(modelSrc), '建模层不应 import 任何模块');
    assert.ok(!/document|window|Math\.random/.test(modelSrc), '建模层不应使用 DOM / 随机源');
    const imports = [...textureSrc.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['./starArtModel'], '贴图层应只引用本目录模型');
    assert.ok(!/Math\.random/.test(textureSrc), '贴图层不应使用随机源，保证视觉可复现');
  });
});