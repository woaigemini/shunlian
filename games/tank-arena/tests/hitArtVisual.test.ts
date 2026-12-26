/**
 * 坦克受击美术建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 母版与安全半径：64 × 64 母版、锚点 (32, 32) = 受击点、4× 输出 256 × 256、安全半径 30 母版 px；
 * 2. 3 种受击爆点模型（击穿暖色 / 未击穿冷色 / 墙体中性灰）与 3 种命中标记、1 张受击方向指示齐全；
 * 3. 色板与底盘 / 武器精密沙盘色系一致，击穿 / 未击穿 / 墙体三种语义颜色一眼可分；
 * 4. 受击反馈规则：爆点 / 标记 / 闪白 / 方向 / 红晕存活时间与镜头震动幅度层级（殉爆 > 击穿 > 未击穿）合理；
 * 5. 受击事件 → 爆点 / 标记种类的映射纯函数正确（hitImpactKindFor / hitMarkerKindFor）；
 * 6. 模块边界：建模层零 import 零 DOM，贴图层只引用本目录模型；
 * 7. 烘焙产物：7 张精灵 + hits-atlas.png（1024 × 512）+ hits-sheet.png（1600 × 1000）
 *    与 hits-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  HIT_ART_ANCHOR,
  HIT_ART_DIRECTION,
  HIT_ART_IMPACTS,
  HIT_ART_IMPACT_ORDER,
  HIT_ART_MASTER_SIZE,
  HIT_ART_MARKERS,
  HIT_ART_MARKER_ORDER,
  HIT_ART_MODEL,
  HIT_ART_PALETTE,
  HIT_ART_SAFE_RADIUS,
  HIT_ART_SPRITES,
  HIT_ART_TEXTURE_SCALE,
  HIT_ART_TEXTURE_SIZE,
  HIT_FEEDBACK,
  hitImpactKindFor,
  hitImpactLife,
  hitMarkerKindFor,
  hitMarkerLife,
  hitShakeAmplitude,
} from '../src/hitArt/hitArtModel';
import { HIT_ART_TEXTURE_META } from '../src/hitArt/hitArtTexture';
import { CHASSIS_PALETTE } from '../src/chassis/chassisTexture';
import { WEAPON_PALETTE } from '../src/weapons/weaponTexture';

import { near, readPngHeader } from './helpers/common';
const root = process.cwd();
const HEX_RE = /^#[0-9A-F]{6}$/;

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

describe('坦克受击美术建模与贴图', () => {
  it('母版与安全半径：64 母版、锚点 (32, 32)、4× 输出 256、安全半径 30', () => {
    assert.equal(HIT_ART_MASTER_SIZE, 64);
    assert.deepEqual([...HIT_ART_ANCHOR], [32, 32]);
    assert.equal(HIT_ART_TEXTURE_SIZE, 256);
    assert.equal(HIT_ART_TEXTURE_SCALE, 4);
    assert.equal(HIT_ART_SAFE_RADIUS, 30);
    assert.equal(HIT_ART_SAFE_RADIUS, HIT_ART_MASTER_SIZE / 2 - 2);

    assert.equal(HIT_ART_TEXTURE_META.masterSize, 64);
    assert.deepEqual(HIT_ART_TEXTURE_META.anchor, { x: 32, y: 32 });
    assert.equal(HIT_ART_TEXTURE_META.pixels, 256);
    assert.equal(HIT_ART_TEXTURE_META.scale, 4);

    assert.equal(HIT_ART_MODEL.masterSize, 64);
    assert.deepEqual({ ...HIT_ART_MODEL.anchor }, { x: 32, y: 32 });
    assert.equal(HIT_ART_MODEL.textureSize, 256);
    assert.equal(HIT_ART_MODEL.textureScale, 4);
    assert.equal(HIT_ART_MODEL.safeRadius, 30);
    assert.equal(HIT_ART_MODEL.spriteCount, 7);
  });

  it('7 张贴图清单齐全：3 爆点 + 3 命中标记 + 1 方向指示，键名 / 文件名唯一', () => {
    assert.deepEqual([...HIT_ART_IMPACT_ORDER], ['penetrate', 'deflect', 'wall']);
    assert.deepEqual([...HIT_ART_MARKER_ORDER], ['penetrate', 'deflect', 'kill']);
    assert.equal(HIT_ART_SPRITES.length, 7);
    assert.equal(HIT_ART_MODEL.spriteCount, 7);

    const keys = new Set<string>();
    const files = new Set<string>();
    const groups = { impact: 0, marker: 0, direction: 0 };
    for (const spec of HIT_ART_SPRITES) {
      assert.ok(!keys.has(spec.key), `重复键名 ${spec.key}`);
      keys.add(spec.key);
      assert.ok(!files.has(spec.file), `重复文件名 ${spec.file}`);
      files.add(spec.file);
      assert.match(spec.file, /^hit-[a-z-]+\.png$/);
      assert.ok(spec.label.length > 0 && spec.nameEn.length > 0 && spec.note.length > 12);
      assert.match(spec.accent, HEX_RE);
      groups[spec.group] += 1;
    }
    assert.deepEqual(groups, { impact: 3, marker: 3, direction: 1 });
    assert.deepEqual(
      HIT_ART_SPRITES.map((s) => s.key),
      [
        'impact-penetrate',
        'impact-deflect',
        'impact-wall',
        'marker-penetrate',
        'marker-deflect',
        'marker-kill',
        'direction',
      ],
    );
    assert.deepEqual(
      HIT_ART_SPRITES.map((s) => s.file),
      [
        'hit-penetrate.png',
        'hit-deflect.png',
        'hit-wall.png',
        'hit-marker-penetrate.png',
        'hit-marker-deflect.png',
        'hit-marker-kill.png',
        'hit-direction.png',
      ],
    );
  });

  it('受击爆点模型：击穿暖色最大 / 未击穿冷色偏小 / 墙体中性灰，全部落在安全半径内', () => {
    const p = HIT_ART_IMPACTS.penetrate;
    const d = HIT_ART_IMPACTS.deflect;
    const w = HIT_ART_IMPACTS.wall;
    for (const m of [p, d, w]) {
      assert.equal(m.kind, m.kind);
      assert.ok(m.burstRadius > 0 && m.burstRadius <= 15);
      assert.ok(m.spikeCount >= 5);
      assert.ok(m.shards >= 3 && m.sparks >= 6);
      assert.ok(m.ringRadius > m.burstRadius, '冲击环应在爆点外侧');
      // 冲击环 + 刻度短划完整落在安全半径内
      assert.ok(m.ringRadius + 3.2 <= HIT_ART_SAFE_RADIUS, `${m.label} 冲击环不应超出安全半径`);
      // 火花 / 破片外缘（含 1.12 倍进度放大）不超出安全半径
      assert.ok(m.burstRadius * 1.12 * 1.6 <= HIT_ART_SAFE_RADIUS, `${m.label} 火花不应超出安全半径`);
      assert.match(m.accent, HEX_RE);
      assert.ok(m.designNote.length > 20);
      assert.equal(m.file, `hit-${m.kind}.png`);
    }
    // 击穿爆点最大、未击穿最小（视觉体量与伤害层级一致）
    assert.ok(p.burstRadius > w.burstRadius && w.burstRadius > d.burstRadius);
    assert.ok(p.ringRadius > d.ringRadius && p.ringRadius > w.ringRadius);
    assert.ok(p.shards > d.shards);
    assert.ok(p.sparks > w.sparks);

    // 语义色：击穿暖（红 > 蓝）、未击穿冷（蓝 > 红）、墙体中性（红蓝接近）
    const pr = rgb(p.accent);
    const dr = rgb(d.accent);
    const wr = rgb(w.accent);
    assert.ok(pr[0] > pr[2], '击穿识别色应为暖色');
    assert.ok(dr[2] > dr[0], '未击穿识别色应为冷色');
    assert.ok(Math.abs(wr[0] - wr[2]) < 30, '墙体识别色应为中性灰');
  });

  it('命中标记与受击方向指示：击穿琥珀 / 未击穿冷灰空心 / 击毁玫红加长；方向 +X 指向攻击来源', () => {
    const mp = HIT_ART_MARKERS.penetrate;
    const md = HIT_ART_MARKERS.deflect;
    const mk = HIT_ART_MARKERS.kill;
    for (const m of [mp, md, mk]) {
      assert.ok(m.armInner > 0 && m.armInner < m.armOuter);
      assert.ok(m.armWidth > 0 && m.armWidth < 5);
      assert.ok(m.armOuter <= 25, '刻线外端应落在安全半径内');
      assert.match(m.color, HEX_RE);
      assert.match(m.light, HEX_RE);
      assert.ok(m.designNote.length > 15);
      assert.equal(m.file, `hit-marker-${m.kind}.png`);
    }
    // 击毁最长、未击穿最短
    assert.ok(mk.armOuter > mp.armOuter && mp.armOuter > md.armOuter);
    assert.ok(mk.armWidth > md.armWidth);
    assert.equal(mp.color, '#FDE047');
    assert.equal(md.color, '#CBD5E1');
    assert.equal(mk.color, '#FB7185');
    // 击毁色与受击方向同属玫红体系
    assert.equal(mk.color, HIT_ART_DIRECTION.color);

    const dir = HIT_ART_DIRECTION;
    assert.equal(dir.key, 'direction');
    assert.equal(dir.file, 'hit-direction.png');
    assert.ok(dir.radius > 0 && dir.radius < dir.arrowBaseRadius);
    assert.ok(dir.arrowBaseRadius < dir.arrowTipRadius);
    assert.ok(dir.arrowTipRadius <= HIT_ART_SAFE_RADIUS, '方向箭头尖端应落在安全半径内');
    assert.ok(dir.spanDeg > 0 && dir.spanDeg < 180);
    assert.ok(dir.thickness > 0 && dir.arrowHalfWidth > 0);
    assert.match(dir.color, HEX_RE);
    assert.ok(dir.note.length > 20);
  });

  it('受击事件映射：hitImpactKindFor / hitMarkerKindFor 与反馈规则层级正确', () => {
    // 爆点种类
    assert.equal(hitImpactKindFor(true, false), 'penetrate');
    assert.equal(hitImpactKindFor(false, true), 'deflect');
    assert.equal(hitImpactKindFor(false, false), 'deflect');
    assert.equal(hitImpactKindFor(true, false, true), 'wall');
    assert.equal(hitImpactKindFor(false, true, true), 'wall');

    // 命中标记种类（击毁 > 击穿 > 未击穿）
    assert.equal(hitMarkerKindFor(true, false), 'penetrate');
    assert.equal(hitMarkerKindFor(false, false), 'deflect');
    assert.equal(hitMarkerKindFor(true, true), 'kill');
    assert.equal(hitMarkerKindFor(false, true), 'kill');

    // 存活时间
    assert.equal(hitImpactLife('penetrate'), HIT_FEEDBACK.penetrateLife);
    assert.equal(hitImpactLife('deflect'), HIT_FEEDBACK.deflectLife);
    assert.equal(hitImpactLife('wall'), HIT_FEEDBACK.wallLife);
    assert.ok(HIT_FEEDBACK.penetrateLife > HIT_FEEDBACK.deflectLife);
    assert.ok(HIT_FEEDBACK.deflectLife > HIT_FEEDBACK.wallLife);
    assert.ok(HIT_FEEDBACK.penetrateLife > 0.15 && HIT_FEEDBACK.penetrateLife < 0.6);
    assert.equal(hitMarkerLife('penetrate'), HIT_FEEDBACK.markerLife);
    assert.equal(hitMarkerLife('deflect'), HIT_FEEDBACK.markerLife);
    assert.equal(hitMarkerLife('kill'), HIT_FEEDBACK.killMarkerLife);
    assert.ok(HIT_FEEDBACK.killMarkerLife > HIT_FEEDBACK.markerLife, '击毁标记应停留更久');

    // 镜头震动层级：殉爆 > 击穿 > 未击穿
    assert.equal(hitShakeAmplitude(true), HIT_FEEDBACK.shakePenetrate);
    assert.equal(hitShakeAmplitude(false), HIT_FEEDBACK.shakeHit);
    assert.ok(HIT_FEEDBACK.shakeExplode > HIT_FEEDBACK.shakePenetrate);
    assert.ok(HIT_FEEDBACK.shakePenetrate > HIT_FEEDBACK.shakeHit);
    assert.ok(HIT_FEEDBACK.shakeHit > 0 && HIT_FEEDBACK.shakeLife > 0);

    // 其余反馈时长 / 尺寸
    assert.ok(HIT_FEEDBACK.tankFlashLife > 0 && HIT_FEEDBACK.tankFlashLife < HIT_FEEDBACK.directionLife);
    assert.ok(HIT_FEEDBACK.vignetteLife > 0 && HIT_FEEDBACK.vignetteLife < HIT_FEEDBACK.directionLife);
    assert.ok(HIT_FEEDBACK.directionLife >= HIT_FEEDBACK.shakeLife);
    assert.ok(HIT_FEEDBACK.directionRadiusCells > 1 && HIT_FEEDBACK.directionRadiusCells < 4);
    assert.ok(HIT_FEEDBACK.markerScale > 0.5 && HIT_FEEDBACK.markerScale < 3);
    assert.ok(HIT_FEEDBACK.impactScale > 0.5 && HIT_FEEDBACK.impactScale < 3);
  });

  it('色板与底盘 / 武器一致，暖 / 冷 / 中性三套语义色区分明显', () => {
    const sharedKeys = [
      'structure',
      'mechanical',
      'mechanicalHi',
      'mechanicalLight',
      'ceramic',
      'ceramicShade',
      'highlight',
      'seam',
    ] as const;
    for (const key of sharedKeys) {
      assert.equal(HIT_ART_PALETTE[key], CHASSIS_PALETTE[key], `${key} 应与底盘色板一致`);
      assert.equal(HIT_ART_PALETTE[key], WEAPON_PALETTE[key], `${key} 应与武器色板一致`);
    }
    for (const [key, value] of Object.entries(HIT_ART_PALETTE)) {
      assert.match(value, HEX_RE, `${key} 应为 6 位十六进制色`);
    }
    // 暖色（击穿）红 > 蓝；冷色（未击穿）蓝 > 红；方向玫红红 > 蓝
    const fire = rgb(HIT_ART_PALETTE.fire);
    const fireMid = rgb(HIT_ART_PALETTE.fireMid);
    const deflect = rgb(HIT_ART_PALETTE.deflect);
    const deflectLight = rgb(HIT_ART_PALETTE.deflectLight);
    const direction = rgb(HIT_ART_PALETTE.direction);
    assert.ok(fire[0] > fire[2] && fireMid[0] > fireMid[2]);
    assert.ok(deflect[2] > deflect[0] && deflectLight[2] >= deflectLight[0]);
    assert.ok(direction[0] > direction[2]);
    assert.notEqual(HIT_ART_PALETTE.fire, HIT_ART_PALETTE.deflect);
    assert.notEqual(HIT_ART_PALETTE.deflect, HIT_ART_PALETTE.dust);
    assert.equal(HIT_ART_PALETTE.coreHot, '#FFFFFF');
    assert.equal(HIT_ART_PALETTE.deflectCore, '#FFFFFF');
  });

  it('模块边界：建模层零 import 零 DOM，贴图层只引用本目录模型', () => {
    const dir = path.join(root, 'src', 'hitArt');
    const modelCode = fs.readFileSync(path.join(dir, 'hitArtModel.ts'), 'utf8');
    assert.equal(/from\s*['"]/.test(modelCode), false, 'hitArtModel.ts 不应 import 任何模块');
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'hitArtTexture.ts'), 'utf8');
    const imports = [...textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(imports.length > 0);
    for (const imp of imports) {
      assert.equal(imp, './hitArtModel', `hitArtTexture.ts 不应依赖 ${imp}`);
    }
    assert.equal(/from\s*['"]\.\.\//.test(textureCode), false, '贴图层不应引用目录外模块');
    assert.equal(/new\s+AudioContext/.test(textureCode), false);
  });

  it('烘焙产物与 hits-atlas.json 元数据一致', () => {
    const dir = path.join(root, 'public', 'assets', 'hits');
    const jsonPath = path.join(dir, 'hits-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 hits-atlas.json，请先运行 npm run bake:hits');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    assert.equal(json.meta.image, 'hits-atlas.png');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.size, { w: 1024, h: 512 });
    assert.equal(json.meta.masterSize, 64);
    assert.equal(json.meta.frameSize, 256);
    assert.equal(json.meta.scale, 4);
    assert.deepEqual(json.meta.anchor, { x: 128, y: 128 });
    assert.deepEqual(json.meta.anchorMaster, { x: 32, y: 32 });
    assert.equal(json.meta.safeRadiusMaster, 30);
    assert.equal(json.meta.safeRadiusPx, 120);
    assert.equal(json.meta.spriteCount, 7);

    // 图集 PNG
    const atlasHeader = readPngHeader(path.join(dir, 'hits-atlas.png'));
    assert.equal(atlasHeader.width, 1024);
    assert.equal(atlasHeader.height, 512);
    assert.equal(atlasHeader.colorType, 6, '图集应为 RGBA PNG');

    // 7 张精灵与图集帧
    assert.deepEqual(
      Object.keys(json.frames).sort(),
      HIT_ART_SPRITES.map((s) => s.key).sort(),
    );
    HIT_ART_SPRITES.forEach((spec, i) => {
      const frame = json.frames[spec.key];
      const file = path.join(dir, spec.file);
      assert(fs.existsSync(file), `缺少 ${spec.file}`);
      const header = readPngHeader(file);
      assert.equal(header.width, 256);
      assert.equal(header.height, 256);
      assert.equal(header.colorType, 6, `${spec.file} 应为 RGBA`);
      assert.equal(frame.file, spec.file);
      assert.equal(frame.group, spec.group);
      assert.equal(frame.label, spec.label);
      assert.equal(frame.accent, spec.accent);
      assert.deepEqual(frame.anchor, { x: 128, y: 128 });
      assert.deepEqual(frame.anchorNorm, { x: 0.5, y: 0.5 });
      assert.deepEqual(frame.frame, {
        x: (i % 4) * 256,
        y: Math.floor(i / 4) * 256,
        w: 256,
        h: 256,
      });
    });

    // 模型与反馈规则元数据
    assert.deepEqual(json.impacts.penetrate, HIT_ART_IMPACTS.penetrate);
    assert.deepEqual(json.impacts.deflect, HIT_ART_IMPACTS.deflect);
    assert.deepEqual(json.impacts.wall, HIT_ART_IMPACTS.wall);
    assert.deepEqual(json.markers.penetrate, HIT_ART_MARKERS.penetrate);
    assert.deepEqual(json.markers.deflect, HIT_ART_MARKERS.deflect);
    assert.deepEqual(json.markers.kill, HIT_ART_MARKERS.kill);
    assert.deepEqual(json.direction, HIT_ART_DIRECTION);
    assert.deepEqual(json.feedback, HIT_FEEDBACK);
    near(json.feedback.shakeExplode, 10, 1e-9);
    assert.equal(json.palette.fire, HIT_ART_PALETTE.fire);
    assert.equal(json.palette.deflect, HIT_ART_PALETTE.deflect);

    // 展示总图
    const sheetHeader = readPngHeader(path.join(dir, 'hits-sheet.png'));
    assert.equal(sheetHeader.width, 1600);
    assert.equal(sheetHeader.height, 1000);
    assert.equal(sheetHeader.colorType, 6);
  });
});
