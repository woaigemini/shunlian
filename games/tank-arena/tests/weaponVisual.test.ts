/**
 * 武器建模与贴图自动化测试
 *
 * 验证目标：
 * - 四种武器模型齐全并与武器目录口径、名称一致；
 * - 枢轴锚点与炮口像素坐标映射符合母版约定；
 * - 后坐全行程中炮尾与身管连续覆盖防盾下方不留空隙；
 * - 防盾铆钉避让后缘分缝线与炮根套环；
 * - src/weapons/ 顶层模块零外部目录依赖；
 * - 烘焙 PNG 与 weapon-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WEAPON_CATALOG, WEAPON_ORDER } from '../src/weapons/catalog';
import {
  WEAPON_ANCHOR,
  WEAPON_MASTER_SIZE,
  WEAPON_MODEL_ORDER,
  WEAPON_MODELS,
  WEAPON_TEXTURE_SCALE,
  WEAPON_TEXTURE_SIZE,
  getWeaponModel,
  localToWeaponTexture,
  weaponMuzzlePoint,
} from '../src/weapons/weaponModel';
import { WEAPON_TEXTURE_META } from '../src/weapons/weaponTexture';
import type { WeaponKind } from '../src/weapons/types';
import { readPngHeader } from './helpers/common';

const root = process.cwd();

describe('武器建模与贴图', () => {
  it('四种武器模型齐全并与武器目录口径、名称一致', () => {
    assert.deepEqual([...WEAPON_MODEL_ORDER], [...WEAPON_ORDER]);
    for (const id of WEAPON_ORDER) {
      const m = getWeaponModel(id);
      const spec = WEAPON_CATALOG[id];
      assert.equal(m.id, id);
      assert.equal(m.name, spec.name);
      assert.equal(m.caliberMm, spec.caliberMm);
      assert.equal(WEAPON_MODELS[id], m);
      assert(m.muzzle[0] > m.mantlet.toX + 25, `${id} 炮口应明显位于防盾前方`);
      assert(m.recoilTravel > 0 && m.recoilTravel < 8);
      assert([22, 26, 32, 38].includes(m.seatRingDiameter), `${id} 参考座圈直径应落在通用座圈档位`);
    }

    // 膛口直径与口径单调递增；标准炮炮管最长、重炮身管最粗、重炮制退器最宽
    const bores = WEAPON_ORDER.map((id) => WEAPON_MODELS[id].boreDiameter);
    for (let i = 1; i < bores.length; i++) assert(bores[i] > bores[i - 1]);

    const barrelLen = (id: WeaponKind) => {
      const m = WEAPON_MODELS[id];
      return Math.max(...m.barrels.map((s) => s.toX)) - m.mantlet.toX;
    };
    assert(barrelLen('standard-cannon') > barrelLen('light-cannon'));
    assert(barrelLen('standard-cannon') > barrelLen('heavy-cannon'));

    const rootHalfWidth = (id: WeaponKind) => WEAPON_MODELS[id].barrels[0].halfWidthStart;
    assert(rootHalfWidth('heavy-cannon') > rootHalfWidth('standard-cannon'));
    assert(rootHalfWidth('standard-cannon') > rootHalfWidth('light-cannon'));
    assert(WEAPON_MODELS['heavy-cannon'].muzzleDevice.halfHeight > WEAPON_MODELS['standard-cannon'].muzzleDevice.halfHeight);
  });

  it('枢轴锚点与炮口像素坐标映射符合母版约定', () => {
    assert.equal(WEAPON_MASTER_SIZE, 128);
    assert.deepEqual([...WEAPON_ANCHOR], [56, 64]);
    assert.equal(WEAPON_TEXTURE_SIZE, 256);
    assert.equal(WEAPON_TEXTURE_SCALE, 2);
    assert.equal(WEAPON_TEXTURE_META.pixels, 256);

    const pivotPx = localToWeaponTexture([0, 0], 256);
    assert.deepEqual(pivotPx, { x: 112, y: 128 });

    for (const id of WEAPON_ORDER) {
      const m = WEAPON_MODELS[id];
      const p0 = weaponMuzzlePoint(m, 0);
      const p1 = weaponMuzzlePoint(m, 1);
      assert.equal(p0.x, m.muzzle[0]);
      assert.equal(p1.x, m.muzzle[0] - m.recoilTravel);
      assert(p1.x < p0.x, '后坐时炮口应向后（-X）移动');
      // 超出 [0,1] 的后坐输入截断
      assert.equal(weaponMuzzlePoint(m, -0.5).x, p0.x);
      assert.equal(weaponMuzzlePoint(m, 2).x, p1.x);

      const mpPx = localToWeaponTexture(m.muzzle, 256);
      assert.equal(mpPx.x - pivotPx.x, m.muzzle[0] * 2);
      assert(mpPx.x <= 256 - 10, `${id} 炮口贴图像素不应贴边`);
    }
  });

  it('后坐 0→1 全行程中，炮尾与身管连续覆盖防盾下方不留空隙', () => {
    for (const id of WEAPON_ORDER) {
      const m = WEAPON_MODELS[id];
      for (const r of [0, 0.25, 0.5, 0.75, 1]) {
        const shift = r * m.recoilTravel;
        for (let sx = m.mantlet.fromX; sx <= m.mantlet.toX; sx += 0.25) {
          const localX = sx + shift; // 还原到后坐组未平移前的局部坐标
          const coveredByBox = m.boxes.some(
            (b) => b.group === 'recoil' && localX >= b.x - b.w / 2 && localX <= b.x + b.w / 2,
          );
          const coveredByBarrel = m.barrels.some((s) => localX >= s.fromX && localX <= s.toX);
          assert(coveredByBox || coveredByBarrel, `${id} 在 recoil=${r} 时防盾 x=${sx.toFixed(2)} 处出现覆盖空洞`);
        }
        // 炮根套环处的身管位置同样必须有实体身管（不能从套环里脱出）
        const localExit = m.mantlet.toX + shift;
        assert(
          m.barrels.some((s) => localExit >= s.fromX && localExit <= s.toX),
          `${id} 在 recoil=${r} 时身管退出炮根套环`,
        );
      }
      // 后坐完全缩回时，炮尾前端也不越过防盾前端
      const breechFrontMax = Math.max(
        ...m.boxes.filter((b) => b.group === 'recoil' && b.h > m.barrels[0].halfHeightStart * 2).map((b) => b.x + b.w / 2),
      );
      assert(breechFrontMax - m.recoilTravel < m.mantlet.toX - 4);
    }
  });

  it('防盾铆钉避让后缘分缝线与炮根套环', () => {
    for (const id of WEAPON_ORDER) {
      const m = WEAPON_MODELS[id];
      const seamX = m.mantlet.fromX + 3.4;
      const bushingLeft = m.mantlet.toX - 0.6 - 1.8;
      for (const [x, y, group] of m.rivets) {
        if (group !== 'fixed') continue;
        const onMantlet =
          x >= m.mantlet.fromX &&
          x <= m.mantlet.toX &&
          Math.abs(y) <= m.mantlet.halfHeight;
        if (!onMantlet) continue;
        assert(Math.abs(x - seamX) >= 1.75, `${id} 铆钉 (${x},${y}) 压到防盾后缘分缝线`);
        assert(x + 1.6 <= bushingLeft, `${id} 铆钉 (${x},${y}) 碰到炮根套环`);
        assert(m.mantlet.halfHeight - Math.abs(y) >= 2.4, `${id} 铆钉 (${x},${y}) 太靠近防盾外沿`);
      }
    }
  });

  it('武器建模与贴图文件保持零外部目录依赖', () => {
    const wDir = path.join(root, 'src/weapons');
    for (const f of ['weaponModel.ts', 'weaponTexture.ts']) {
      const code = fs.readFileSync(path.join(wDir, f), 'utf8');
      for (const match of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        assert(match[1].startsWith('./'), `${f} 不应外部 import ${match[1]}`);
      }
      assert(!/bounce|ricochet/i.test(code));
    }
  });

  it('烘焙导出的 PNG 与 weapon-atlas.json 元数据一致', () => {
    const dir = path.join(root, 'public/assets/weapons');
    const jsonPath = path.join(dir, 'weapon-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 weapon-atlas.json，请先运行 npm run bake:weapons');

    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(json.meta.image, 'weapon-atlas.png');
    assert.deepEqual(json.meta.anchor, { x: 112, y: 128 });

    const atlasHeader = readPngHeader(path.join(dir, 'weapon-atlas.png'));
    assert.equal(atlasHeader.width, 512);
    assert.equal(atlasHeader.height, 512);
    assert.equal(atlasHeader.colorType, 6, '图集应为 RGBA PNG');

    WEAPON_ORDER.forEach((id, i) => {
      const m = WEAPON_MODELS[id];
      const header = readPngHeader(path.join(dir, `${id}.png`));
      assert.equal(header.width, 256);
      assert.equal(header.height, 256);
      assert.equal(header.colorType, 6, `${id}.png 应为 RGBA`);

      const frame = json.frames[id];
      assert(frame, `atlas JSON 缺少 ${id}`);
      assert.deepEqual(frame.frame, { x: (i % 2) * 256, y: Math.floor(i / 2) * 256, w: 256, h: 256 });
      assert.deepEqual(frame.anchor, { x: 112, y: 128 });
      assert(Math.abs(frame.muzzle.localX - m.muzzle[0]) < 1e-9);
      assert(Math.abs(frame.muzzle.offsetX - m.muzzle[0] * 2) < 1e-9);
      assert(Math.abs(frame.recoilTravelPx - m.recoilTravel * 2) < 1e-9);
      assert(Math.abs(frame.boreDiameterPx - m.boreDiameter * 2) < 1e-9);
    });
  });
});
