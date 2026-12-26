/**
 * 炮弹建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 四款炮弹与武器目录一一对应，曳光识别色与调试游乐场保持一致；
 * 2. 静态弹药侧视锚点、尺寸比例与弹种造型特征正确；
 * 3. 飞行弹丸尾迹方向严格朝运动反方向（-X），推荐游戏缩放随格距线性变化；
 * 4. 炮弹建模与贴图文件零外部目录依赖、无反弹标识符；
 * 5. 已烘焙 PNG 与图集 JSON 的帧矩形、锚点、尺寸一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WEAPON_CATALOG, WEAPON_ORDER } from '../src/weapons/catalog';
import {
  FLIGHT_MODELS,
  PROJECTILE_TRACER_COLORS,
  ROUND_MODELS,
  localToFlightTexture,
  localToRoundTexture,
  recommendedFlightScale,
} from '../src/weapons/projectileModel';
import { WEAPON_TEXTURE_META } from '../src/weapons/weaponTexture';

import { readPngHeader } from './helpers/common';
const root = process.cwd();

describe('炮弹建模与贴图', () => {
  it('四种炮弹齐全、口径与武器一致，曳光色对齐游乐场识别色', () => {
    const expectedColors: Record<string, string> = {
      'machine-gun': '#a3e635',
      'light-cannon': '#34d399',
      'standard-cannon': '#38bdf8',
      'heavy-cannon': '#fb923c',
    };
    for (const id of WEAPON_ORDER) {
      const r = ROUND_MODELS[id];
      const f = FLIGHT_MODELS[id];
      assert(r && f, `缺少 ${id} 的炮弹模型`);
      assert.equal(r.weaponId, id);
      assert.equal(f.weaponId, id);
      assert.equal(r.caliberMm, WEAPON_CATALOG[id].caliberMm);
      assert.equal(r.designNote.length > 10, true);
      assert.equal(f.tracerColor, expectedColors[id]);
      assert.equal(PROJECTILE_TRACER_COLORS[id], expectedColors[id]);
    }
  });

  it('静态弹药弹底锚点与总长相符，四款长度与外径层次分明', () => {
    assert.equal(localToRoundTexture([0, 0], 256).x, 44);
    assert.equal(localToRoundTexture([0, 0], 256).y, 128);
    assert.equal(WEAPON_TEXTURE_META.masterSize, 128);

    for (const id of WEAPON_ORDER) {
      const r = ROUND_MODELS[id];
      const maxPieceX = Math.max(...r.pieces.flatMap((p) => p.points.map((pt) => pt[0])));
      assert(Math.abs(maxPieceX - r.totalLength) < 1e-6, `${id} 弹尖轮廓与 totalLength 不一致`);
      assert(r.maxRadius > 0 && r.maxRadius * 2 < r.totalLength * 0.6, `${id} 外径相对全长合理`);

      const tipPx = localToRoundTexture([r.totalLength, 0], 256);
      assert.equal(tipPx.x - 44, r.totalLength * 2, `${id} 弹尖像素位置应与弹底锚点相差 totalLength*2`);
      assert(tipPx.x < 246, `${id} 弹尖不贴画布右边缘`);
    }

    // 静态全长：APFSDS 长杆弹最长、重炮榴弹次之、轻炮紧凑药筒最短
    assert(ROUND_MODELS['standard-cannon'].totalLength > ROUND_MODELS['heavy-cannon'].totalLength);
    assert(ROUND_MODELS['heavy-cannon'].totalLength > ROUND_MODELS['machine-gun'].totalLength);
    assert(ROUND_MODELS['machine-gun'].totalLength > ROUND_MODELS['light-cannon'].totalLength);
    // 弹体最大外径：重炮最粗，机枪最细
    assert(ROUND_MODELS['heavy-cannon'].maxRadius > ROUND_MODELS['light-cannon'].maxRadius);
    assert(ROUND_MODELS['light-cannon'].maxRadius > ROUND_MODELS['machine-gun'].maxRadius);

    // APFSDS 特征：两片尾翼 + 细长钨钢杆
    const ap = ROUND_MODELS['standard-cannon'];
    assert.equal(ap.fins.length, 2);
    const rod = ap.pieces.find((p) => p.material === 'tungsten');
    assert(rod, '标准炮弹应有钨钢穿甲杆');
    assert(rod.halfHeight < 2.5);
  });

  it('飞行弹丸尾迹向 -X 延伸（与 +X 飞行方向相反），锚点与缩放规则正确', () => {
    const a = localToFlightTexture([0, 0]);
    assert.deepEqual(a, { x: 172, y: 64 });

    for (const id of WEAPON_ORDER) {
      const f = FLIGHT_MODELS[id];
      assert(f.noseLocalX > 0 && f.tailLocalX < 0);
      assert(f.noseLocalX > f.tailLocalX);
      assert(f.trail.fromX <= f.tailLocalX + 0.01, `${id} 尾迹应从弹尾向后延伸`);
      assert(f.trail.toX < f.trail.fromX, `${id} 尾迹末端必须位于尾迹起点的 -X 侧`);
      assert(f.trail.halfWidthStart >= f.trail.halfWidthEnd);
      assert(f.collisionRadius > 0);

      const nosePx = localToFlightTexture([f.noseLocalX, 0]);
      assert.equal(nosePx.x - 172, f.noseLocalX * 2);
    }
    // 重炮弹尾烟团全部在画布高度内
    for (const p of FLIGHT_MODELS['heavy-cannon'].trail.puffs ?? []) {
      assert(Math.abs(p.y) + p.r < 28);
    }

    assert.equal(recommendedFlightScale(80), recommendedFlightScale(40) * 2);
    assert(recommendedFlightScale(40) > 0);
  });

  it('炮弹建模与贴图模块保持零外部目录依赖、无反弹标识符', () => {
    const wDir = path.join(root, 'src/weapons');
    for (const f of ['projectileModel.ts', 'projectileTexture.ts']) {
      const code = fs.readFileSync(path.join(wDir, f), 'utf8');
      for (const match of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        assert(match[1].startsWith('./'), `${f} 不应外部 import ${match[1]}`);
      }
      assert(!/bounce|ricochet/i.test(code), `${f} 不应包含反弹标识符`);
    }
  });

  it('烘焙产物 PNG 与两套图集 JSON 坐标一致', () => {
    const dir = path.join(root, 'public/assets/projectiles');
    const roundJsonPath = path.join(dir, 'round-atlas.json');
    const flightJsonPath = path.join(dir, 'flight-atlas.json');
    assert(fs.existsSync(roundJsonPath) && fs.existsSync(flightJsonPath), '请先运行 npm run bake:projectiles');

    const rJson = JSON.parse(fs.readFileSync(roundJsonPath, 'utf8'));
    const fJson = JSON.parse(fs.readFileSync(flightJsonPath, 'utf8'));

    assert.deepEqual(rJson.meta.origin, { x: 44, y: 128 });
    assert.deepEqual(fJson.meta.anchor, { x: 172, y: 64 });
    assert(rJson.frames['heavy-cannon'].totalLengthPx > 0);
    assert.equal(fJson.meta.straightLineOnly, true);

    const rAtlas = readPngHeader(path.join(dir, 'round-atlas.png'));
    assert.deepEqual([rAtlas.width, rAtlas.height, rAtlas.colorType], [512, 512, 6]);
    const fAtlas = readPngHeader(path.join(dir, 'flight-atlas.png'));
    assert.deepEqual([fAtlas.width, fAtlas.height, fAtlas.colorType], [512, 256, 6]);

    WEAPON_ORDER.forEach((id, i) => {
      const rp = readPngHeader(path.join(dir, `round-${id}.png`));
      assert.deepEqual([rp.width, rp.height, rp.colorType], [256, 256, 6]);
      const fp = readPngHeader(path.join(dir, `flight-${id}.png`));
      assert.deepEqual([fp.width, fp.height, fp.colorType], [256, 128, 6]);

      assert.deepEqual(rJson.frames[id].frame, { x: (i % 2) * 256, y: Math.floor(i / 2) * 256, w: 256, h: 256 });
      assert.deepEqual(rJson.frames[id].origin, { x: 44, y: 128 });

      assert.deepEqual(fJson.frames[id].frame, { x: (i % 2) * 256, y: Math.floor(i / 2) * 128, w: 256, h: 128 });
      assert.deepEqual(fJson.frames[id].anchor, { x: 172, y: 64 });
      assert.equal(fJson.frames[id].tracerColor, PROJECTILE_TRACER_COLORS[id]);
      assert(fJson.frames[id].noseOffsetPx > 0);
    });

    assert(fs.existsSync(path.join(dir, 'projectile-sheet.png')), '缺少 projectile-sheet.png 总览图');
  });
});
