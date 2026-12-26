/**
 * 战术小地图（左上角雷达，仅显示视野范围）自动化测试
 *
 * 覆盖纯逻辑层（不依赖 DOM / Canvas）：
 * - 小地图布局：按当前视野宽高比等比缩放、网格步长、世界坐标 → 小地图像素映射；
 * - 雷达扫描模型：扫描推进与回绕、方位角命中回波、回波衰减、整圈触发、大步长、复位。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTACT_ENEMY,
  MINIMAP_GRID_STEPS,
  MINIMAP_MAX_HEIGHT,
  MINIMAP_MAX_WIDTH,
  MINIMAP_MIN_GRID_PX,
  RADAR_INITIAL_ANGLE,
  RADAR_PING_HOLD,
  RADAR_SWEEP_SPEED,
  RadarModel,
  chooseGridStep,
  computeMinimapLayout,
  normalizeAngle,
  worldToMinimap,
  type RadarContactInput,
} from '../src/game/minimap';

const TAU = Math.PI * 2;

function contactAtAngle(id: string, angle: number, distance = 10): RadarContactInput {
  return { id, x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
}

describe('1. 视野布局与网格', () => {
  it('小地图尺寸只由当前视野决定：保持视野宽高比、贴满上限且网格不小于最小像素间距', () => {
    // 典型视野（世界格）：窄屏 / 宽屏 / 小窗 / 超宽 / 方形
    const views: Array<[number, number]> = [
      [18.875, 16.875],
      [31.25, 18.75],
      [12, 9],
      [40, 20],
      [25, 25],
    ];
    for (const [vw, vh] of views) {
      const layout = computeMinimapLayout(vw, vh);

      assert.ok(layout.width > 0 && layout.width <= MINIMAP_MAX_WIDTH + 1e-9, `视野 ${vw}×${vh} 宽度应不超过上限`);
      assert.ok(layout.height > 0 && layout.height <= MINIMAP_MAX_HEIGHT + 1e-9, `视野 ${vw}×${vh} 高度应不超过上限`);
      assert.ok(
        Math.abs(layout.width - MINIMAP_MAX_WIDTH) < 1e-6 || Math.abs(layout.height - MINIMAP_MAX_HEIGHT) < 1e-6,
        `视野 ${vw}×${vh} 应至少在一个方向上贴满上限`,
      );
      assert.ok(
        Math.abs(layout.width / layout.height - vw / vh) < 1e-9,
        `视野 ${vw}×${vh} 应严格保持视野宽高比`,
      );
      assert.ok(
        layout.gridStep * layout.scale >= MINIMAP_MIN_GRID_PX - 1e-9,
        `视野 ${vw}×${vh} 网格像素间距应不小于最小值`,
      );
      assert.ok(MINIMAP_GRID_STEPS.includes(layout.gridStep), `视野 ${vw}×${vh} 网格步长应取自候选表`);
    }
  });

  it('世界坐标 → 小地图像素映射以当前镜头视野左上角为原点，四角严格贴合画布', () => {
    const layout = computeMinimapLayout(31.25, 18.75);
    const viewX = 12.5;
    const viewY = 8.25;

    const topLeft = worldToMinimap(viewX, viewY, layout, viewX, viewY);
    assert.ok(Math.abs(topLeft.x) < 1e-9 && Math.abs(topLeft.y) < 1e-9);

    const bottomRight = worldToMinimap(viewX + layout.viewWidth, viewY + layout.viewHeight, layout, viewX, viewY);
    assert.ok(Math.abs(bottomRight.x - layout.width) < 1e-9);
    assert.ok(Math.abs(bottomRight.y - layout.height) < 1e-9);

    const center = worldToMinimap(viewX + layout.viewWidth / 2, viewY + layout.viewHeight / 2, layout, viewX, viewY);
    assert.ok(Math.abs(center.x - layout.width / 2) < 1e-9);
    assert.ok(Math.abs(center.y - layout.height / 2) < 1e-9);

    // 线性比例
    const p = worldToMinimap(viewX + 10, viewY + 4, layout, viewX, viewY);
    assert.ok(Math.abs(p.x - 10 * layout.scale) < 1e-9);
    assert.ok(Math.abs(p.y - 4 * layout.scale) < 1e-9);
  });

  it('网格步长按比例选取：比例越小步长越大，极端比例回退到最大候选', () => {
    assert.equal(chooseGridStep(8), 2);
    assert.equal(chooseGridStep(4), 4);
    assert.equal(chooseGridStep(0.72), 20);
    assert.equal(chooseGridStep(0.5), 25);
    assert.equal(chooseGridStep(0.01), MINIMAP_GRID_STEPS[MINIMAP_GRID_STEPS.length - 1]);
    for (let i = 1; i < MINIMAP_GRID_STEPS.length; i += 1) {
      assert.ok(MINIMAP_GRID_STEPS[i]! > MINIMAP_GRID_STEPS[i - 1]!, '候选步长应严格递增');
    }
  });
});

describe('2. 角度归一化', () => {
  it('任意角度归一化到 [0, 2π)', () => {
    assert.equal(normalizeAngle(0), 0);
    assert.ok(Math.abs(normalizeAngle(TAU) - 0) < 1e-12);
    assert.ok(Math.abs(normalizeAngle(-Math.PI / 2) - (Math.PI * 3) / 2) < 1e-12);
    assert.ok(Math.abs(normalizeAngle(TAU + 0.3) - 0.3) < 1e-12);
    assert.ok(Math.abs(normalizeAngle(-TAU - 0.3) - (TAU - 0.3)) < 1e-12);
    for (const v of [-100, -3.3, -0.001, 0.001, 3.3, 100]) {
      const n = normalizeAngle(v);
      assert.ok(n >= 0 && n < TAU, `${v} 归一化后应在 [0, 2π)`);
    }
  });
});

describe('3. 雷达扫描模型', () => {
  it('初始扫描角指向正上方，按角速度顺时针推进并回绕', () => {
    const radar = new RadarModel();
    assert.ok(Math.abs(radar.sweepAngle - normalizeAngle(RADAR_INITIAL_ANGLE)) < 1e-12);
    assert.ok(Math.abs(radar.sweepAngle - (Math.PI * 3) / 2) < 1e-12);

    const before = radar.sweepAngle;
    radar.update(0.1, { x: 0, y: 0 }, []);
    const expected = normalizeAngle(before + RADAR_SWEEP_SPEED * 0.1);
    assert.ok(Math.abs(radar.sweepAngle - expected) < 1e-12);

    const wrapRadar = new RadarModel({ initialAngle: (Math.PI * 3) / 2, sweepSpeed: 2 });
    wrapRadar.update(0.5, { x: 0, y: 0 }, []);
    assert.ok(Math.abs(wrapRadar.sweepAngle - normalizeAngle((Math.PI * 3) / 2 + 1)) < 1e-12);
    wrapRadar.update(0.5, { x: 0, y: 0 }, []);
    assert.ok(wrapRadar.sweepAngle < 1, '扫过 2π 后应回绕到小角度');
    assert.ok(Math.abs(wrapRadar.sweepAngle - normalizeAngle((Math.PI * 3) / 2 + 2)) < 1e-12);
  });

  it('扫描线扫到目标方位时触发回波，未扫到的目标保持静默', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 2 });
    const ahead = contactAtAngle('ahead', 0.1);
    const behind = contactAtAngle('behind', Math.PI);

    const pinged = radar.update(0.1, { x: 0, y: 0 }, [ahead, behind]);
    assert.deepEqual(pinged, ['ahead']);
    assert.equal(radar.contact('ahead')?.glow, 1);
    assert.equal(radar.contact('ahead')?.pingAge, 0);
    assert.equal(radar.contact('behind')?.glow, 0);
    assert.equal(radar.contact('behind')?.pingAge, Number.POSITIVE_INFINITY);
  });

  it('目标刚好在扫描线正前方时首帧即触发回波', () => {
    const radar = new RadarModel({ initialAngle: RADAR_INITIAL_ANGLE, sweepSpeed: RADAR_SWEEP_SPEED });
    // 正上方（与初始扫描角同向）
    const pinged = radar.update(0.016, { x: 0, y: 0 }, [{ id: CONTACT_ENEMY, x: 0, y: -12 }]);
    assert.deepEqual(pinged, [CONTACT_ENEMY]);
    assert.equal(radar.contact(CONTACT_ENEMY)?.glow, 1);
  });

  it('扫描线跨过 2π 回绕时仍能命中跨零点方位角的目标', () => {
    const radar = new RadarModel({ initialAngle: TAU - 0.05, sweepSpeed: 1, pingHold: 2 });
    const target = contactAtAngle('wrap', 0.02);
    const pinged = radar.update(0.1, { x: 0, y: 0 }, [target]);
    assert.deepEqual(pinged, ['wrap']);
  });

  it('回波亮度随保持时间线性衰减，pingAge 递增，扫中时重置', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 2 });
    const target = contactAtAngle('t', 0.1);

    radar.update(0.1, { x: 0, y: 0 }, [target]);
    assert.equal(radar.contact('t')?.glow, 1);

    // 目标不再出现在传入列表中，已有回波仍继续衰减
    radar.update(0.5, { x: 0, y: 0 }, []);
    const half = radar.contact('t');
    assert.ok(Math.abs((half?.glow ?? -1) - 0.75) < 1e-9);
    assert.ok(Math.abs((half?.pingAge ?? -1) - 0.5) < 1e-9);

    radar.update(1.5, { x: 0, y: 0 }, []);
    assert.equal(radar.contact('t')?.glow, 0);
    assert.ok(Math.abs((radar.contact('t')?.pingAge ?? -1) - 2) < 1e-9);
  });

  it('完整一圈内同一目标只触发一次回波，下一圈再次触发', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 0.5 });
    const target = contactAtAngle('t', 0.5);

    let pingCount = 0;
    for (let i = 0; i < 63; i += 1) {
      // 累计 6.3 rad，略多于一圈
      const pinged = radar.update(0.1, { x: 0, y: 0 }, [target]);
      if (pinged.includes('t')) pingCount += 1;
    }
    assert.equal(pingCount, 1);

    for (let i = 0; i < 63; i += 1) {
      const pinged = radar.update(0.1, { x: 0, y: 0 }, [target]);
      if (pinged.includes('t')) pingCount += 1;
    }
    assert.equal(pingCount, 2);
  });

  it('单帧扫描角度覆盖整圈时命中全部目标', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 2 });
    const contacts = [
      contactAtAngle('a', 0.5),
      contactAtAngle('b', Math.PI),
      contactAtAngle('c', (Math.PI * 3) / 2),
    ];
    const pinged = radar.update(4, { x: 0, y: 0 }, contacts);
    assert.deepEqual(pinged, ['a', 'b', 'c']);
    for (const c of contacts) assert.equal(radar.contact(c.id)?.glow, 1);
  });

  it('dt 为 0 或负数时不推进扫描、不触发回波，但已有回波不衰减', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 2 });
    const target = contactAtAngle('t', 0.05);
    radar.update(0.1, { x: 0, y: 0 }, [target]);
    const angle = radar.sweepAngle;
    const glow = radar.contact('t')?.glow;

    assert.deepEqual(radar.update(0, { x: 0, y: 0 }, [target]), []);
    assert.deepEqual(radar.update(-0.5, { x: 0, y: 0 }, [target]), []);
    assert.equal(radar.sweepAngle, angle);
    assert.equal(radar.contact('t')?.glow, glow);
  });

  it('方位角按雷达原点（玩家位置）计算，而非小地图中心', () => {
    const radar = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 2 });
    const origin = { x: 100, y: 100 };
    // 目标在原点正右方 → 方位角 0，初始扫描线直接命中
    const pinged = radar.update(0.1, origin, [{ id: 'east', x: 130, y: 100 }]);
    assert.deepEqual(pinged, ['east']);

    // 同样位于 (130,100) 的目标若以地图中心为原点则方位角不同，不应被同帧命中
    const radar2 = new RadarModel({ initialAngle: 0, sweepSpeed: 1, pingHold: 2 });
    const notPinged = radar2.update(0.05, { x: 0, y: 0 }, [{ id: 'east', x: 130, y: 100 }]);
    assert.deepEqual(notPinged, []);
  });

  it('reset 复位扫描角并清空全部回波状态', () => {
    const radar = new RadarModel({ initialAngle: RADAR_INITIAL_ANGLE });
    radar.update(0.3, { x: 0, y: 0 }, [contactAtAngle('t', RADAR_INITIAL_ANGLE)]);
    assert.equal(radar.contact('t')?.glow, 1);
    assert.notEqual(radar.sweepAngle, normalizeAngle(RADAR_INITIAL_ANGLE));

    radar.reset();
    assert.ok(Math.abs(radar.sweepAngle - normalizeAngle(RADAR_INITIAL_ANGLE)) < 1e-12);
    assert.equal(radar.contact('t'), undefined);
  });

  it('默认参数与常量口径一致', () => {
    const radar = new RadarModel();
    radar.update(1, { x: 0, y: 0 }, []);
    assert.ok(Math.abs(radar.sweepAngle - normalizeAngle(RADAR_INITIAL_ANGLE + RADAR_SWEEP_SPEED)) < 1e-12);
    assert.equal(radar.pingRingLife > 0, true);
    assert.ok(RADAR_PING_HOLD > 0);
  });
});
