/**
 * 底盘炮台接口贴图模型与车轮转动运动学测试
 *
 * 全部在 Node 环境运行（不依赖 DOM / Canvas）：
 * 1. 四种底盘接口数量严格遵循新炮台机制（1 / 1 / 2 / 2），坐标与 sizeScale 直接同源 getTurretSlotPlacement；
 * 2. 双接口底盘：主大接口（-Y，1.0）与副小接口（+Y，0.72）同 X 紧凑布置在同一转动平台上，直径比严格 0.72；
 * 3. 接口之间不重叠，且不压履带内沿（位于甲板走廊内）；
 * 4. 专门的转动平台：与 mount 同源、包含全部接口座圈、不压核心光环且完整落在装甲甲板内；
 * 5. 车轮与主动轮运动学：纯滚动无滑移 θ = s / R，改变 wheelRotation 或 treadOffset 都能驱动转动；
 * 6. 已烘焙图集 JSON 包含完整接口与转动平台元数据且与模型一致，PNG 尺寸正确。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHASSIS_MASTER_SIZE,
  CHASSIS_MODELS,
  CHASSIS_ORDER,
  computeTrackMotion,
  computeWheelMotion,
  type Vec2,
} from '../src/chassis/chassisModel';
import {
  CHASSIS_TURRET_SLOT_COUNT,
  SUB_INTERFACE_SIZE_SCALE,
  getTurretPlatformPlacement,
  getTurretSlotPlacement,
} from '../src/chassis/mount';

const root = process.cwd();

/** 点是否在多边形内（射线法） */
function pointInPolygon(point: Vec2, polygon: readonly Vec2[]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const crosses = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

describe('底盘炮台接口与轮胎转动', () => {
  it('接口数量与位置严格同源 ./mount 的新炮台机制（1/1/2/2）', () => {
    for (const id of CHASSIS_ORDER) {
      const m = CHASSIS_MODELS[id];
      const count = CHASSIS_TURRET_SLOT_COUNT[id];
      assert.equal(m.interfaces.length, count, `${id} 原生接口数应为 ${count}`);
      assert.equal(count, id === 'armored-car' || id === 'light-tank' ? 1 : 2);

      m.interfaces.forEach((itf, i) => {
        const p = getTurretSlotPlacement(i, count, m.size.length, m.size.width);
        assert.equal(itf.slotIndex, i);
        assert(Math.abs(itf.x - p.x) < 1e-9, `${id} 接口 ${i} x 应与 getTurretSlotPlacement 一致`);
        assert(Math.abs(itf.y - p.y) < 1e-9, `${id} 接口 ${i} y 应与 getTurretSlotPlacement 一致`);
        assert.equal(itf.sizeScale, p.sizeScale);
        assert.equal(itf.interfaceSize, p.interfaceSize);
      });

      // mount 兼容别名等于主接口
      assert.equal(m.mount.x, m.interfaces[0].x);
      assert.equal(m.mount.y, m.interfaces[0].y);
      assert.equal(m.mount.diameter, m.interfaces[0].diameter);
    }
  });

  it('双接口左右平行、左大右小（副接口直径严格 0.72× 主接口）', () => {
    for (const id of ['medium-tank', 'heavy-tank'] as const) {
      const m = CHASSIS_MODELS[id];
      const [main, sub] = m.interfaces;
      assert(main && sub);
      assert.equal(main.interfaceSize, 'large');
      assert.equal(sub.interfaceSize, 'small');
      assert.equal(main.sizeScale, 1);
      assert.equal(sub.sizeScale, SUB_INTERFACE_SIZE_SCALE);
      assert(main.y < 0 && sub.y > 0, '主接口在左（-Y），副接口在右（+Y）');
      assert(Math.abs(main.x - sub.x) < 1e-9, '双接口纵向 x 必须相同（同一转动平台上并排）');
      assert(Math.abs(sub.diameter / main.diameter - SUB_INTERFACE_SIZE_SCALE) < 1e-9);
      assert(sub.bolts < main.bolts);
    }
  });

  it('接口互不重叠且不侵入履带区域，全部落在母版贴图内', () => {
    for (const id of CHASSIS_ORDER) {
      const m = CHASSIS_MODELS[id];
      for (const itf of m.interfaces) {
        const rOuter = itf.diameter / 2 + (itf.armoredCollar ? (itf.interfaceSize === 'small' ? 3.8 : 4.4) : 1.5);
        // 在母版 [-64, 64] 范围内
        assert(Math.abs(itf.x) + rOuter <= 63, `${id} 接口 x 超界`);
        assert(Math.abs(itf.y) + rOuter <= 63, `${id} 接口 y 超界`);
        // 不侵入履带内沿（履带位于车体两侧外侧）
        for (const tr of m.tracks) {
          if (Math.sign(itf.y) === Math.sign(tr.y)) {
            const trackInnerY = Math.abs(tr.y) - tr.width / 2;
            assert(Math.abs(itf.y) + rOuter <= trackInnerY + 0.1, `${id} 接口侵入同侧履带内沿`);
          }
        }
        // 白热核心不被接口外径覆盖（核心半径按白热核芯近似 D/4）
        const distCore = Math.hypot(itf.x - m.core.x, itf.y - m.core.y);
        assert(distCore > rOuter, `${id} 接口外圈压到核心`);
      }
      // 双接口圆环外廓互不相交（紧凑共用同一转动平台，保留细缝即可）
      if (m.interfaces.length >= 2) {
        const [a, b] = m.interfaces;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        assert(d > a.diameter / 2 + b.diameter / 2 + 1.5, `${id} 主副接口环之间应留有清晰间距`);
      }
      assert.equal(CHASSIS_MASTER_SIZE, 128);
    }
  });

  it('专门的转动平台：位于车体中心、包含全部接口座圈、完整落在装甲甲板内；核心位于车尾可被平台部分覆盖', () => {
    for (const id of CHASSIS_ORDER) {
      const m = CHASSIS_MODELS[id];
      const count = CHASSIS_TURRET_SLOT_COUNT[id];
      const placement = getTurretPlatformPlacement(count, m.size.length, m.size.width);
      assert.equal(m.platform.x, placement.x, `${id} 平台 x 应与 mount 一致`);
      assert.equal(m.platform.y, placement.y, `${id} 平台 y 应与 mount 一致`);
      assert.equal(m.platform.radius, placement.radius, `${id} 平台半径应与 mount 一致`);

      // 炮台转动平台位于车体中心
      assert.equal(m.platform.x, 0, `${id} 转动平台应位于车体中心 x = 0`);
      assert.equal(m.platform.y, 0, `${id} 转动平台应位于车体中轴线 y = 0`);

      // 所有炮塔接口座圈（含外底衬 1.5 余量）都落在平台圆内
      for (const itf of m.interfaces) {
        const dist = Math.hypot(itf.x - m.platform.x, itf.y - m.platform.y);
        assert(
          dist + itf.diameter / 2 + 1.5 <= m.platform.radius + 1e-9,
          `${id} 接口 ${itf.slotIndex} 座圈超出转动平台半径`,
        );
      }

      // 平台外轮廓（含护环/环槽）完整落在装甲甲板多边形内
      const pad = m.platform.armoredRim ? 2.9 : 1.9;
      const r = m.platform.radius + pad;
      for (let k = 0; k < 72; k += 1) {
        const a = (k / 72) * Math.PI * 2;
        const pt: Vec2 = [m.platform.x + Math.cos(a) * r, m.platform.y + Math.sin(a) * r];
        assert(pointInPolygon(pt, m.armorHull.points), `${id} 转动平台超出装甲甲板 (${pt[0].toFixed(1)}, ${pt[1].toFixed(1)})`);
      }

      // 母版边界内
      assert(Math.abs(m.platform.x) + r <= 63, `${id} 平台 x 超出母版`);
      assert(Math.abs(m.platform.y) + r <= 63, `${id} 平台 y 超出母版`);

      // 核心位于平台后方：允许核心底座/光环被平台（含护环/环槽）部分覆盖，但白热核芯不能被大面积遮挡
      assert(m.core.x < m.platform.x - m.platform.radius, `${id} 核心应位于转动平台后方`);
      const coreDist = Math.hypot(m.core.x - m.platform.x, m.core.y - m.platform.y);
      const coreBaseR = m.core.diameter / 2 + 2.4;
      const whiteR = m.core.diameter / 2 - 2.75;
      assert(coreDist - coreBaseR < r, `${id} 核心底座应被转动平台边缘部分覆盖`);
      assert(coreDist - whiteR >= m.platform.radius - 1.5, `${id} 白热核芯不应被平台盘面大面积遮挡`);

      // 核心底座与光环完整落在装甲甲板内
      const haloR = m.core.diameter / 2 + 4.8;
      for (const [rr, label] of [[coreBaseR, '核心底座'], [haloR, '核心光环']] as const) {
        for (let k = 0; k < 36; k += 1) {
          const a = (k / 36) * Math.PI * 2;
          const pt: Vec2 = [m.core.x + Math.cos(a) * rr, m.core.y + Math.sin(a) * rr];
          assert(pointInPolygon(pt, m.armorHull.points), `${id} ${label}超出装甲甲板 (${pt[0].toFixed(1)}, ${pt[1].toFixed(1)})`);
        }
      }
    }
  });

  it('车轮纯滚动与履带运动学：wheelRotation 或 treadOffset 任一都能驱动转动', () => {
    const wheel = { length: 20 };
    const m0 = computeWheelMotion(wheel, 0, 0);
    assert.equal(m0.travel, 0);
    assert.equal(m0.hubAngle, 0);

    const m1 = computeWheelMotion(wheel, 1, 0);
    assert(Math.abs(m1.travel - 10) < 1e-9, '轮半径 R = length/2 = 10，转 1 rad 线位移为 R');
    assert(Math.abs(m1.hubAngle - 1) < 1e-9, '纯滚动轮毂转角等于输入转角');

    // 仅给履带平移 treadOffset 时轮毂也同步转动，方向一致
    const m2 = computeWheelMotion(wheel, 0, 5);
    assert(Math.abs(m2.hubAngle - 0.5) < 1e-9);

    // 倒车（负角度）反向滚动
    const mRev = computeWheelMotion(wheel, -0.5, 0);
    assert(mRev.travel < 0 && mRev.hubAngle < 0);

    // 履带板位移与主动轮转角严格满足 θ = s / r_end
    const track = { y: 28, length: 84, width: 7.4, lugs: 15 };
    const t0 = computeTrackMotion(track, 0, 0);
    assert.equal(t0.beltShift, 0);
    const t1 = computeTrackMotion(track, 12, 0.5);
    assert(t1.beltShift > 12);
    assert(Math.abs(t1.sprocketAngle - t1.beltShift / t1.endRadius) < 1e-12);
  });

  it('烘焙后的 chassis-atlas.json 含完整接口数组并与模型一致', () => {
    const dir = path.join(root, 'public/assets/chassis');
    const jsonPath = path.join(dir, 'chassis-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 chassis-atlas.json，请先运行 npm run bake:chassis');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert(json.meta.turretInterfaceRule, 'atlas meta 应说明新炮台接口规则');
    assert.equal(json.meta.bakedMountType, 'universal');

    for (const id of CHASSIS_ORDER) {
      const m = CHASSIS_MODELS[id];
      const f = json.frames[id];
      assert(f, `缺少 ${id} 图集帧`);
      assert.equal(f.interfaces.length, m.interfaces.length);
      f.interfaces.forEach((itf: Record<string, number>, i: number) => {
        const src = m.interfaces[i];
        assert(Math.abs(itf.localX - src.x) < 1e-9);
        assert(Math.abs(itf.localY - src.y) < 1e-9);
        assert(Math.abs(itf.diameter - src.diameter) < 1e-9);
        assert(Math.abs(itf.diameterPx - src.diameter * 2) < 1e-9);
      });
      const buf = fs.readFileSync(path.join(dir, `${id}.png`));
      assert.equal(buf.readUInt32BE(16), 256);
      assert.equal(buf.readUInt32BE(20), 256);

      // 转动平台独立图层：元数据与模型一致，且存在同尺寸 RGBA 平台贴图
      assert(f.platform, `缺少 ${id} 转动平台元数据`);
      assert.equal(f.platform.layerSprite, `${id}-platform.png`);
      assert(Math.abs(f.platform.localX - m.platform.x) < 1e-9);
      assert(Math.abs(f.platform.localY - m.platform.y) < 1e-9);
      assert(Math.abs(f.platform.radius - m.platform.radius) < 1e-9);
      assert(Math.abs(f.platform.radiusPx - m.platform.radius * 2) < 1e-9);
      assert.equal(f.platform.armoredRim, m.platform.armoredRim);
      const pbuf = fs.readFileSync(path.join(dir, `${id}-platform.png`));
      assert.equal(pbuf.readUInt32BE(16), 256);
      assert.equal(pbuf.readUInt32BE(20), 256);
      assert.equal(pbuf[25], 6, `${id}-platform.png 应为 RGBA`);
    }
    assert(json.meta.platformLayerRule, 'atlas meta 应说明转动平台独立图层规则');
  });
});
