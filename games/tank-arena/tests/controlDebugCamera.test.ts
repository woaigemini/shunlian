import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ARENA_CAMERA_CONFIG,
  applyArenaWheel,
  cameraViewport,
  createArenaCamera,
  requestArenaOverview,
  resetArenaCamera,
  updateArenaCamera,
  type ArenaCameraState,
} from '../src/controlDebug/camera';

const WORLD_W = 1120;
const WORLD_H = 720;
const CFG = ARENA_CAMERA_CONFIG;

function advance(
  cam: ArenaCameraState,
  seconds: number,
  opts: { focusX?: number; focusY?: number; active?: boolean } = {},
): void {
  const dt = 1 / 60;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i += 1) {
    updateArenaCamera(cam, dt, {
      worldW: WORLD_W,
      worldH: WORLD_H,
      focusX: opts.focusX ?? WORLD_W / 2,
      focusY: opts.focusY ?? WORLD_H / 2,
      active: opts.active ?? false,
      config: CFG,
    });
  }
}

describe('地图相机：滚轮缩放限幅、跟随、自动回全图', () => {
  it('初始 1.0× 全图视野正好覆盖整张地图，范围限制在 1.0×–2.4×', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    const vp = cameraViewport(cam, WORLD_W, WORLD_H);
    assert.equal(vp.zoom, 1);
    assert.deepEqual(
      { left: vp.left, top: vp.top, width: vp.width, height: vp.height },
      { left: 0, top: 0, width: WORLD_W, height: WORLD_H },
    );

    // 连续上滚放大：不会超过 2.4×
    for (let i = 0; i < 40; i += 1) applyArenaWheel(cam, -100, CFG);
    assert.equal(cam.targetZoom, CFG.maxZoom);
    advance(cam, 1, { active: true });
    assert.equal(cam.zoom, CFG.maxZoom);
    const zoomed = cameraViewport(cam, WORLD_W, WORLD_H);
    assert(Math.abs(zoomed.width - WORLD_W / CFG.maxZoom) < 1e-6);
    assert(Math.abs(zoomed.height - WORLD_H / CFG.maxZoom) < 1e-6);

    // 连续下滚缩小：不会低于 1.0×
    for (let i = 0; i < 40; i += 1) applyArenaWheel(cam, 100, CFG);
    assert.equal(cam.targetZoom, CFG.minZoom);
    advance(cam, 1, { active: true });
    assert.equal(cam.zoom, CFG.minZoom);
    assert.equal(cameraViewport(cam, WORLD_W, WORLD_H).width, WORLD_W);
  });

  it('滚轮按档位步进并累计小增量（触控板/高精度滚轮不会一滑到底）', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    assert.equal(applyArenaWheel(cam, -30, CFG), false);
    assert.equal(applyArenaWheel(cam, -30, CFG), false);
    assert.equal(applyArenaWheel(cam, -30, CFG), false);
    assert.equal(cam.targetZoom, 1, '未达阈值不缩放');
    assert.equal(applyArenaWheel(cam, -30, CFG), true);
    assert(Math.abs(cam.targetZoom - CFG.wheelStep) < 1e-9);
    assert.equal(applyArenaWheel(cam, 100, CFG), true);
    assert(Math.abs(cam.targetZoom - 1) < 1e-9, '反向滚轮回到 1.0×');
    assert.equal(cam.wheelHold, CFG.wheelHold);
  });

  it('放大后镜头平滑跟随坦克，并被钳制在地图边界内不露出黑边', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    for (let i = 0; i < 10; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 0.8, { focusX: 600, focusY: 380, active: true });
    assert(Math.abs(cam.zoom - CFG.maxZoom) < 1e-3);
    assert(Math.abs(cam.x - 600) < 1, `镜头应跟随到坦克 x，实际 ${cam.x}`);
    assert(Math.abs(cam.y - 380) < 1, `镜头应跟随到坦克 y，实际 ${cam.y}`);

    // 坦克移动到左上角：视野左上角贴住地图边界 (0,0)
    advance(cam, 2, { focusX: 20, focusY: 20, active: true });
    const halfW = WORLD_W / cam.zoom / 2;
    const halfH = WORLD_H / cam.zoom / 2;
    assert(Math.abs(cam.x - halfW) < 0.2, `左上角应钳制到半视野宽，实际 ${cam.x}`);
    assert(Math.abs(cam.y - halfH) < 0.2);
    const vpTL = cameraViewport(cam, WORLD_W, WORLD_H);
    assert(vpTL.left >= -1e-6 && vpTL.top >= -1e-6);

    // 坦克移动到右下角：视野右下角贴住地图边界
    advance(cam, 2, { focusX: 1100, focusY: 700, active: true });
    assert(Math.abs(cam.x - (WORLD_W - halfW)) < 0.2);
    assert(Math.abs(cam.y - (WORLD_H - halfH)) < 0.2);
    const vpBR = cameraViewport(cam, WORLD_W, WORLD_H);
    assert(vpBR.left + vpBR.width <= WORLD_W + 1e-6);
    assert(vpBR.top + vpBR.height <= WORLD_H + 1e-6);
  });

  it('坦克静止约 2.8 秒后自动平滑回到全图；持续行动时不会自动回退', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    for (let i = 0; i < 10; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 1, { active: true });
    assert.equal(cam.zoom, CFG.maxZoom);

    // 一直行动：超过等待时间也保持放大
    advance(cam, 6, { active: true });
    assert.equal(cam.autoReturning, false);
    assert.equal(cam.targetZoom, CFG.maxZoom);
    assert.equal(cam.zoom, CFG.maxZoom);

    // 停止行动：等待期内不触发
    advance(cam, CFG.autoReturnDelay - 0.15, { active: false });
    assert.equal(cam.autoReturning, false);
    assert.equal(cam.zoom, CFG.maxZoom);

    // 超过等待期：自动回全图平滑进行，最终停在 1.0× 且镜头回到地图中心
    advance(cam, 0.3, { active: false });
    assert.equal(cam.autoReturning, true);
    assert.equal(cam.targetZoom, CFG.minZoom);
    advance(cam, 0.25, { active: false, focusX: 100, focusY: 100 });
    assert(cam.zoom < CFG.maxZoom && cam.zoom > CFG.minZoom, '回退过程应为平滑过渡而非瞬跳');
    advance(cam, 3, { active: false, focusX: 100, focusY: 100 });
    assert.equal(cam.autoReturning, false);
    assert.equal(cam.zoom, CFG.minZoom);
    assert.equal(cam.x, WORLD_W / 2);
    assert.equal(cam.y, WORLD_H / 2);
  });

  it('自动回退途中坦克重新行动：取消自动回退并停留在当前倍率', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    for (let i = 0; i < 10; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 1, { active: true });
    advance(cam, CFG.autoReturnDelay + 0.3, { active: false });
    assert.equal(cam.autoReturning, true);
    advance(cam, 0.2, { active: false });
    const midZoom = cam.zoom;
    assert(midZoom < CFG.maxZoom && midZoom > CFG.minZoom);

    advance(cam, 0.05, { active: true, focusX: 700, focusY: 400 });
    assert.equal(cam.autoReturning, false);
    assert(Math.abs(cam.targetZoom - cam.zoom) < 0.02, '取消自动回退后目标倍率应保持当前倍率');
    assert(cam.zoom > CFG.minZoom + 0.2, '不应继续向全图收缩');
    advance(cam, 1, { active: true, focusX: 700, focusY: 400 });
    assert(Math.abs(cam.zoom - midZoom) < 0.15);
  });

  it('滚轮保护时间：刚缩放完不会立刻被自动收回；自动回退途中滚轮从当前倍率继续', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    for (let i = 0; i < 8; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 0.8, { active: true });
    const zoomed = cam.zoom;
    // 停止行动：保护期还剩约 0.4s，期间不累计静止时间
    advance(cam, 0.3, { active: false });
    assert.equal(cam.idleTime, 0);
    assert.equal(cam.autoReturning, false);
    // 保护期结束后还要等满 autoReturnDelay
    advance(cam, CFG.autoReturnDelay + 0.2, { active: false });
    assert.equal(cam.autoReturning, true);
    assert(cam.zoom < zoomed);

    // 自动回退途中再次上滚：取消回退，从当前倍率放大一档
    const before = cam.zoom;
    assert.equal(applyArenaWheel(cam, -100, CFG), true);
    assert.equal(cam.autoReturning, false);
    assert(Math.abs(cam.targetZoom - Math.min(CFG.maxZoom, before * CFG.wheelStep)) < 1e-6);
  });

  it('点击回到全图不被坦克操作取消；重置相机立即贴回 1.0× 中心', () => {
    const cam = createArenaCamera(WORLD_W, WORLD_H);
    for (let i = 0; i < 6; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 0.8, { active: true, focusX: 800, focusY: 500 });
    assert(cam.zoom > 1.5);

    requestArenaOverview(cam, CFG);
    advance(cam, 0.2, { active: true, focusX: 800, focusY: 500 });
    assert(cam.targetZoom === CFG.minZoom, '手动回全图目标不应被行动取消');
    advance(cam, 1.5, { active: true, focusX: 800, focusY: 500 });
    assert.equal(cam.zoom, CFG.minZoom);
    assert.equal(cam.x, WORLD_W / 2);
    assert.equal(cam.y, WORLD_H / 2);

    for (let i = 0; i < 5; i += 1) applyArenaWheel(cam, -100, CFG);
    advance(cam, 0.5, { active: true, focusX: 200, focusY: 200 });
    resetArenaCamera(cam, WORLD_W, WORLD_H);
    assert.equal(cam.zoom, 1);
    assert.equal(cam.targetZoom, 1);
    assert.equal(cam.x, WORLD_W / 2);
    assert.equal(cam.y, WORLD_H / 2);
    assert.equal(cam.autoReturning, false);
    assert.equal(cam.wheelAccum, 0);
  });
});
