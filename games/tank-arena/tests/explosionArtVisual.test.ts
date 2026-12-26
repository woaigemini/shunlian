/**
 * 坦克核心殉爆美术建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 母版与换算：128 × 128 母版、锚点 (64, 64) = 爆心、2× 输出 256 × 256、最大半径 60 母版 px = 3 格参考；
 *    缩放函数与 coreExplosion 的 coreBlastRadius 同口径（冲击波环满半径 = 玩法爆炸半径）；
 * 2. 8 帧时间轴连续覆盖 0–1，explosionFrameAt 边界与钳制正确，秒级时间区间与 0.95 s 总时长一致；
 * 3. 序列帧参数单调演化：冲击波环单调外扩且始终包住火球、火球先胀后碎、热量单调下降、
 *    烟尘先增后散、残片单调外抛、余烬每帧都有、末帧只剩焦痕余温；
 * 4. 色板与底盘 / 武器精密沙盘色系一致，阵营识别色与基地 #38BDF8 / #FB7185 同口径；
 * 5. 模块边界：建模层零 import 零 DOM，贴图层只引用本目录模型；
 * 6. 烘焙产物：explosion-player-f0..f7 / explosion-enemy-f0..f7 / explosion-scorch / explosions-atlas.png
 *    / explosions-sheet.png 与 explosions-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  EXPLOSION_ART_ANCHOR,
  EXPLOSION_ART_DURATION,
  EXPLOSION_ART_FACTIONS,
  EXPLOSION_ART_FRAME_COUNT,
  EXPLOSION_ART_FRAMES,
  EXPLOSION_ART_MASTER_SIZE,
  EXPLOSION_ART_MAX_RADIUS,
  EXPLOSION_ART_MODEL,
  EXPLOSION_ART_PALETTE,
  EXPLOSION_ART_PX_PER_CELL,
  EXPLOSION_ART_REFERENCE_RADIUS_CELLS,
  EXPLOSION_ART_SCORCH,
  EXPLOSION_ART_TEXTURE_SCALE,
  EXPLOSION_ART_TEXTURE_SIZE,
  explosionArtScaleForRadius,
  explosionFrameAt,
  explosionFrameAtProgress,
  explosionFrameModel,
  explosionFrameTimeRange,
} from '../src/explosionArt/explosionArtModel';
import {
  EXPLOSION_ART_TEXTURE_META,
  EXPLOSION_ART_TOTAL_FRAMES,
  explosionFrameKey,
} from '../src/explosionArt/explosionArtTexture';
import { CORE_BLAST_PARAMS, coreBlastRadius, coreEnergy } from '../src/chassis/coreExplosion';
import { CHASSIS_PALETTE } from '../src/chassis/chassisTexture';
import { WEAPON_PALETTE } from '../src/weapons/weaponTexture';
import { BASE_ART_FACTIONS } from '../src/baseArt/baseArtModel';

import { near, readPngHeader } from './helpers/common';
const root = process.cwd();
const HEX_RE = /^#[0-9A-F]{6}$/;

describe('坦克核心殉爆美术建模与贴图', () => {
  it('母版与换算：128 母版、锚点 (64, 64)、2× 输出 256、最大半径 60 = 3 格参考', () => {
    assert.equal(EXPLOSION_ART_MASTER_SIZE, 128);
    assert.deepEqual([...EXPLOSION_ART_ANCHOR], [64, 64]);
    assert.equal(EXPLOSION_ART_TEXTURE_SIZE, 256);
    assert.equal(EXPLOSION_ART_TEXTURE_SCALE, 2);
    assert.equal(EXPLOSION_ART_MAX_RADIUS, 60);
    assert.equal(EXPLOSION_ART_PX_PER_CELL, 20);
    assert.equal(EXPLOSION_ART_REFERENCE_RADIUS_CELLS, 3);
    assert.equal(EXPLOSION_ART_DURATION, 0.95);
    assert.equal(EXPLOSION_ART_FRAME_COUNT, 8);
    assert.equal(EXPLOSION_ART_MAX_RADIUS / EXPLOSION_ART_PX_PER_CELL, EXPLOSION_ART_REFERENCE_RADIUS_CELLS);

    // 最大半径 + 安全边完整落在母版内（4 px 余量）
    assert.ok(EXPLOSION_ART_MAX_RADIUS <= EXPLOSION_ART_MASTER_SIZE / 2 - 4);

    // 贴图元数据
    assert.equal(EXPLOSION_ART_TEXTURE_META.masterSize, 128);
    assert.deepEqual(EXPLOSION_ART_TEXTURE_META.anchor, { x: 64, y: 64 });
    assert.equal(EXPLOSION_ART_TEXTURE_META.pixels, 256);
    assert.equal(EXPLOSION_ART_TEXTURE_META.scale, 2);
    assert.equal(EXPLOSION_ART_TEXTURE_META.maxRadiusPx, 60);
    assert.equal(EXPLOSION_ART_TEXTURE_META.maxRadiusTexturePx, 120);
    assert.equal(EXPLOSION_ART_MODEL.frameCount, 8);
    assert.equal(EXPLOSION_ART_MODEL.duration, 0.95);

    // 运行时缩放：参考半径 3 格 @ 20 px/格 → scale 1（母版 1:1）
    near(explosionArtScaleForRadius(3, 20), 1, 1e-12);
    near(explosionArtScaleForRadius(3, 32), 1.6, 1e-12);
    near(explosionArtScaleForRadius(4, 32), 128 / 60, 1e-12);
    near(explosionArtScaleForRadius(1.44, 32), (1.44 * 32) / 60, 1e-12);
    // 越界 / 非法输入归零
    assert.equal(explosionArtScaleForRadius(0, 32), 0);
    assert.equal(explosionArtScaleForRadius(-2, 32), 0);
    assert.equal(explosionArtScaleForRadius(3, 0), 0);
    assert.equal(explosionArtScaleForRadius(Number.NaN, 32), 0);
    assert.equal(explosionArtScaleForRadius(3, Number.POSITIVE_INFINITY), 0);

    // 与核心殉爆公式同口径：冲击波环满半径 = blastRadius（格）× 每格像素
    for (const x of [0, 0.25, 0.5, 0.75, 1]) {
      const radiusCells = coreBlastRadius(x, 0);
      const scale = explosionArtScaleForRadius(radiusCells, 32);
      near(scale * EXPLOSION_ART_MAX_RADIUS, radiusCells * 32, 1e-9, `核心规格 ${x} 的缩放应与 blastRadius 对齐`);
      // 典型无炮伤加成半径落在 1.44–4.0 格之间，母版 3 格参考半径正好居中
      assert.ok(radiusCells >= 1.44 - 1e-9 && radiusCells <= 4 + 1e-9);
    }
    near(coreBlastRadius(0, 0), CORE_BLAST_PARAMS.radiusBase + CORE_BLAST_PARAMS.radiusPerEnergy * coreEnergy(0), 1e-12);
    assert.ok(EXPLOSION_ART_REFERENCE_RADIUS_CELLS > coreBlastRadius(0, 0));
    assert.ok(EXPLOSION_ART_REFERENCE_RADIUS_CELLS < coreBlastRadius(1, 0));
  });

  it('8 帧时间轴连续覆盖 0–1，explosionFrameAt 边界与钳制正确', () => {
    assert.equal(EXPLOSION_ART_FRAMES.length, 8);
    assert.equal(EXPLOSION_ART_TOTAL_FRAMES, 8);
    assert.equal(EXPLOSION_ART_FRAME_COUNT, EXPLOSION_ART_FRAMES.length);

    const keys = new Set<string>();
    const labels = new Set<string>();
    for (let i = 0; i < EXPLOSION_ART_FRAMES.length; i += 1) {
      const f = EXPLOSION_ART_FRAMES[i];
      assert.equal(f.index, i);
      assert.ok(!keys.has(f.key), `重复帧 key ${f.key}`);
      keys.add(f.key);
      assert.ok(!labels.has(f.label), `重复帧 label ${f.label}`);
      labels.add(f.label);
      assert.ok(f.label.length >= 3, `帧 ${i} 缺少中文标签`);
      assert.ok(f.nameEn.length > 3, `帧 ${i} 缺少英文标签`);
      assert.ok(f.note.length > 12, `帧 ${i} 缺少说明`);
      assert.ok(f.end > f.start, `帧 ${i} 时间区间必须为正`);
    }
    // 连续覆盖 0–1
    assert.equal(EXPLOSION_ART_FRAMES[0].start, 0);
    assert.equal(EXPLOSION_ART_FRAMES[EXPLOSION_ART_FRAMES.length - 1].end, 1);
    for (let i = 1; i < EXPLOSION_ART_FRAMES.length; i += 1) {
      assert.equal(EXPLOSION_ART_FRAMES[i].start, EXPLOSION_ART_FRAMES[i - 1].end, `帧 ${i} 起点应接上一帧终点`);
    }

    // 进度 → 帧序号
    assert.equal(explosionFrameAt(0), 0);
    assert.equal(explosionFrameAt(0.999), 7);
    assert.equal(explosionFrameAt(1), 7);
    assert.equal(explosionFrameAt(1.5), 7);
    assert.equal(explosionFrameAt(-2), 0);
    assert.equal(explosionFrameAt(Number.NaN), 0);
    for (const f of EXPLOSION_ART_FRAMES) {
      assert.equal(explosionFrameAt(f.start + 1e-6), f.index, `进度 ${f.start} 应落在帧 ${f.index}`);
      if (f.index > 0) {
        assert.equal(explosionFrameAt(f.start - 1e-6), f.index - 1, `进度 ${f.start} 前一瞬应落在帧 ${f.index - 1}`);
      }
    }
    assert.equal(explosionFrameModel(99).index, 7);
    assert.equal(explosionFrameModel(-3).index, 0);
    assert.equal(explosionFrameModel(Number.NaN).index, 0);
    assert.equal(explosionFrameAtProgress(0.42).index, 3);
    assert.equal(explosionFrameKey(0), 'flash');
    assert.equal(explosionFrameKey(7), 'residue');

    // 秒级时间区间与 0.95 s 总时长一致
    const first = explosionFrameTimeRange(EXPLOSION_ART_FRAMES[0]);
    const last = explosionFrameTimeRange(EXPLOSION_ART_FRAMES[EXPLOSION_ART_FRAMES.length - 1]);
    assert.equal(first.start, 0);
    near(last.end, 0.95, 1e-9);
    for (let i = 1; i < EXPLOSION_ART_FRAMES.length; i += 1) {
      const prev = explosionFrameTimeRange(EXPLOSION_ART_FRAMES[i - 1]);
      const cur = explosionFrameTimeRange(EXPLOSION_ART_FRAMES[i]);
      near(prev.end, cur.start, 1e-9, `帧 ${i} 秒级区间应连续`);
    }
  });

  it('序列帧参数演化：冲击波单调外扩且始终包住火球，火球先胀后碎，热量 / 烟尘 / 残片 / 余烬按序推进', () => {
    const frames = EXPLOSION_ART_FRAMES;
    const last = frames[frames.length - 1];

    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i];
      assert.ok(f.shockRadius > 0 && f.shockRadius <= 1, `帧 ${i} 冲击波半径越界`);
      assert.ok(f.fireballRadius >= 0 && f.fireballRadius <= 1, `帧 ${i} 火球半径越界`);
      assert.ok(f.fireballHeat >= 0 && f.fireballHeat <= 1);
      assert.ok(f.shockAlpha >= 0 && f.shockAlpha <= 1);
      assert.ok(f.shockWidth > 0);
      assert.ok(f.debrisRadius >= 0 && f.debrisRadius <= 1);
      assert.ok(f.debrisAlpha >= 0 && f.debrisAlpha <= 1);
      assert.ok(f.smokeRadius >= 0 && f.smokeRadius <= 1);
      assert.ok(f.smokeAlpha >= 0 && f.smokeAlpha <= 1);
      assert.ok(f.scorchAlpha >= 0 && f.scorchAlpha <= 1);
      assert.ok(f.embers > 0, `帧 ${i} 应至少保留少量余烬`);
      // 冲击波环必须始终包住火球（环满半径 = 玩法爆炸半径）
      assert.ok(f.shockRadius > f.fireballRadius, `帧 ${i} 冲击波环应包住火球`);
    }

    // 冲击波环：半径单调不减，末帧到达满半径；不透明度单调不增
    for (let i = 1; i < frames.length; i += 1) {
      assert.ok(frames[i].shockRadius >= frames[i - 1].shockRadius, `帧 ${i} 冲击波半径应单调外扩`);
      assert.ok(frames[i].shockAlpha <= frames[i - 1].shockAlpha, `帧 ${i} 冲击波应逐步淡出`);
    }
    assert.equal(frames[5].shockRadius, 1, '浓烟帧冲击波环应抵达满半径');
    assert.equal(last.shockAlpha, 0, '末帧冲击波环应完全淡出');

    // 火球：第 3 帧达到峰值，之后单调碎裂；末帧熄灭
    const peak = 3;
    for (let i = 1; i <= peak; i += 1) {
      assert.ok(frames[i].fireballRadius > frames[i - 1].fireballRadius, `帧 ${i} 火球应继续膨胀`);
    }
    for (let i = peak + 1; i < frames.length; i += 1) {
      assert.ok(frames[i].fireballRadius <= frames[i - 1].fireballRadius, `帧 ${i} 火球应逐步碎裂`);
    }
    assert.equal(last.fireballRadius, 0);
    assert.equal(last.fireballHeat, 0);

    // 热量 / 核心 / 星芒：单调不增
    for (let i = 1; i < frames.length; i += 1) {
      assert.ok(frames[i].fireballHeat <= frames[i - 1].fireballHeat, `帧 ${i} 热量应单调下降`);
      assert.ok(frames[i].coreRadius <= frames[i - 1].coreRadius, `帧 ${i} 白热核心应单调缩小`);
      assert.ok(frames[i].flareLength <= frames[i - 1].flareLength, `帧 ${i} 十字星芒应单调缩短`);
    }
    assert.equal(frames[0].fireballHeat, 1);
    assert.ok(frames[0].flareLength > 0 && frames[3].flareLength === 0);

    // 烟尘：第 5 帧峰值后衰减；帧 0–1 无烟
    const smokePeak = 5;
    assert.equal(frames[0].smokeAlpha, 0);
    assert.equal(frames[1].smokeAlpha, 0);
    for (let i = 2; i <= smokePeak; i += 1) {
      assert.ok(frames[i].smokeAlpha > frames[i - 1].smokeAlpha, `帧 ${i} 烟尘应继续增浓`);
      assert.ok(frames[i].smoke > frames[i - 1].smoke, `帧 ${i} 烟团数应继续增加`);
    }
    for (let i = smokePeak + 1; i < frames.length; i += 1) {
      assert.ok(frames[i].smokeAlpha < frames[i - 1].smokeAlpha, `帧 ${i} 烟尘应逐步消散`);
      assert.ok(frames[i].smoke < frames[i - 1].smoke);
    }

    // 残片：帧 0 尚未飞散，之后单调外抛
    assert.equal(frames[0].debris, 0);
    assert.equal(frames[0].debrisRadius, 0);
    for (let i = 1; i < frames.length; i += 1) {
      assert.ok(frames[i].debris > 0, `帧 ${i} 应有残片`);
      assert.ok(frames[i].debrisRadius > frames[i - 1].debrisRadius, `帧 ${i} 残片应继续外抛`);
    }
    assert.ok(last.debris < frames[4].debris, '末帧残片数量应比峰值少');

    // 焦痕：随帧加深到第 5 帧峰值后略微回退；末帧仍保留
    for (let i = 1; i <= 5; i += 1) {
      assert.ok(frames[i].scorchAlpha > frames[i - 1].scorchAlpha, `帧 ${i} 焦痕应加深`);
    }
    assert.ok(frames[6].scorchAlpha < frames[5].scorchAlpha);
    assert.ok(frames[7].scorchAlpha > 0.3 && frames[7].scorchAlpha < frames[6].scorchAlpha);

    // 余烬：中段最多，末帧最少
    assert.ok(frames[3].embers >= frames[0].embers);
    assert.ok(last.embers < frames[3].embers);
  });

  it('色板与底盘 / 武器一致，阵营识别色与基地 #38BDF8 / #FB7185 同口径', () => {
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
      assert.equal(EXPLOSION_ART_PALETTE[key], CHASSIS_PALETTE[key], `${key} 应与底盘色板一致`);
      assert.equal(EXPLOSION_ART_PALETTE[key], WEAPON_PALETTE[key], `${key} 应与武器色板一致`);
    }
    for (const [key, value] of Object.entries(EXPLOSION_ART_PALETTE)) {
      assert.match(value, HEX_RE, `${key} 应为 6 位十六进制色`);
    }
    assert.equal(EXPLOSION_ART_PALETTE.coreHot, '#FFFFFF');

    // 火色为暖色（红 > 蓝），烟尘 / 焦痕压暗
    const rgb = (hex: string): [number, number, number] => {
      const n = Number.parseInt(hex.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    };
    const fireMid = rgb(EXPLOSION_ART_PALETTE.fireMid);
    const fire = rgb(EXPLOSION_ART_PALETTE.fire);
    assert.ok(fireMid[0] > fireMid[2] && fire[0] > fire[2], '火色应为暖色');
    const scorch = rgb(EXPLOSION_ART_PALETTE.scorch);
    assert.ok(scorch[0] < 40 && scorch[1] < 40 && scorch[2] < 40, '焦痕应为近黑深色');

    // 阵营识别色与基地阵营完全一致
    assert.equal(EXPLOSION_ART_FACTIONS.player.accent, BASE_ART_FACTIONS.player.accent);
    assert.equal(EXPLOSION_ART_FACTIONS.player.accent, '#38BDF8');
    assert.equal(EXPLOSION_ART_FACTIONS.player.accentLight, BASE_ART_FACTIONS.player.accentLight);
    assert.equal(EXPLOSION_ART_FACTIONS.player.accentDeep, BASE_ART_FACTIONS.player.accentDeep);
    assert.equal(EXPLOSION_ART_FACTIONS.enemy.accent, BASE_ART_FACTIONS.enemy.accent);
    assert.equal(EXPLOSION_ART_FACTIONS.enemy.accent, '#FB7185');
    assert.equal(EXPLOSION_ART_FACTIONS.enemy.accentLight, BASE_ART_FACTIONS.enemy.accentLight);
    assert.equal(EXPLOSION_ART_FACTIONS.enemy.accentDeep, BASE_ART_FACTIONS.enemy.accentDeep);
    for (const side of ['player', 'enemy'] as const) {
      const fac = EXPLOSION_ART_FACTIONS[side];
      assert.equal(fac.side, side);
      assert.ok(fac.name.length >= 3 && fac.nameEn.length >= 3);
      assert.ok(fac.designNote.length > 10);
      assert.match(fac.accent, HEX_RE);
      assert.match(fac.accentLight, HEX_RE);
      assert.match(fac.accentDeep, HEX_RE);
    }
    assert.notEqual(EXPLOSION_ART_FACTIONS.player.accent, EXPLOSION_ART_FACTIONS.enemy.accent);

    // 焦痕贴花模型
    assert.equal(EXPLOSION_ART_SCORCH.file, 'explosion-scorch.png');
    assert.ok(EXPLOSION_ART_SCORCH.radius > 0 && EXPLOSION_ART_SCORCH.radius <= EXPLOSION_ART_MAX_RADIUS);
    assert.ok(EXPLOSION_ART_SCORCH.sootRays >= 8);
    assert.ok(EXPLOSION_ART_SCORCH.cracks >= 4);
    assert.ok(EXPLOSION_ART_SCORCH.debrisBits >= 4);
    assert.ok(EXPLOSION_ART_SCORCH.embers >= 3);
    assert.ok(EXPLOSION_ART_SCORCH.note.length > 20);
  });

  it('模块边界：建模层零 import 零 DOM，贴图层只引用本目录模型', () => {
    const dir = path.join(root, 'src', 'explosionArt');
    const modelCode = fs.readFileSync(path.join(dir, 'explosionArtModel.ts'), 'utf8');
    assert.equal(/from\s*['"]/.test(modelCode), false, 'explosionArtModel.ts 不应 import 任何模块');
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'explosionArtTexture.ts'), 'utf8');
    const imports = [...textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.ok(imports.length > 0);
    for (const imp of imports) {
      assert.equal(imp, './explosionArtModel', `explosionArtTexture.ts 不应依赖 ${imp}`);
    }
    assert.equal(/from\s*['"]\.\.\//.test(textureCode), false, '贴图层不应引用目录外模块');
    assert.equal(/new\s+AudioContext/.test(textureCode), false);
  });

  it('烘焙产物与 explosions-atlas.json 元数据一致', () => {
    const dir = path.join(root, 'public', 'assets', 'explosions');
    const jsonPath = path.join(dir, 'explosions-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 explosions-atlas.json，请先运行 npm run bake:explosions');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    assert.equal(json.meta.image, 'explosions-atlas.png');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.size, { w: 1024, h: 1280 });
    assert.equal(json.meta.masterSize, 128);
    assert.equal(json.meta.frameSize, 256);
    assert.equal(json.meta.scale, 2);
    assert.deepEqual(json.meta.anchor, { x: 128, y: 128 });
    assert.deepEqual(json.meta.anchorMaster, { x: 64, y: 64 });
    assert.equal(json.meta.maxRadiusMaster, 60);
    assert.equal(json.meta.maxRadiusPx, 120);
    assert.equal(json.meta.pxPerCell, 20);
    assert.equal(json.meta.pxPerCellAtScale, 40);
    assert.equal(json.meta.referenceRadiusCells, 3);
    assert.equal(json.meta.duration, 0.95);
    assert.equal(json.meta.frameCount, 8);

    // 阵营识别色
    assert.equal(json.factions.player.accent, '#38BDF8');
    assert.equal(json.factions.enemy.accent, '#FB7185');

    // 时间轴元数据与模型一致
    assert.equal(json.timeline.duration, 0.95);
    assert.equal(json.timeline.frames.length, 8);
    json.timeline.frames.forEach((tf: { index: number; key: string; shockRadius: number; fireballRadius: number; smoke: number }, i: number) => {
      const m = EXPLOSION_ART_FRAMES[i];
      assert.equal(tf.index, i);
      assert.equal(tf.key, m.key);
      assert.equal(tf.shockRadius, m.shockRadius);
      assert.equal(tf.fireballRadius, m.fireballRadius);
      assert.equal(tf.smoke, m.smoke);
    });

    // 核心殉爆公式参数与样例
    assert.equal(json.blast.energyBase, CORE_BLAST_PARAMS.energyBase);
    assert.equal(json.blast.energyGain, CORE_BLAST_PARAMS.energyGain);
    assert.equal(json.blast.radiusBase, CORE_BLAST_PARAMS.radiusBase);
    assert.equal(json.blast.radiusPerEnergy, CORE_BLAST_PARAMS.radiusPerEnergy);
    assert.equal(json.blast.radiusPerTurretDamage, CORE_BLAST_PARAMS.radiusPerTurretDamage);
    assert.ok(Array.isArray(json.blast.samples) && json.blast.samples.length === 4);
    for (const s of json.blast.samples as Array<{ coreSpec: number; coreEnergy: number; coreOnlyRadius: number }>) {
      near(s.coreEnergy, coreEnergy(s.coreSpec), 1e-9);
      near(s.coreOnlyRadius, coreBlastRadius(s.coreSpec, 0), 1e-9);
    }

    // 焦痕贴花元数据
    assert.equal(json.scorch.file, 'explosion-scorch.png');
    assert.equal(json.scorch.radiusMaster, 54);
    assert.equal(json.scorch.radiusPx, 108);
    assert.equal(json.scorch.sootRays, EXPLOSION_ART_SCORCH.sootRays);
    assert.equal(json.scorch.cracks, EXPLOSION_ART_SCORCH.cracks);
    assert.equal(json.scorch.debrisBits, EXPLOSION_ART_SCORCH.debrisBits);
    assert.equal(json.scorch.embers, EXPLOSION_ART_SCORCH.embers);

    // 图集 PNG
    const atlasHeader = readPngHeader(path.join(dir, 'explosions-atlas.png'));
    assert.equal(atlasHeader.width, 1024);
    assert.equal(atlasHeader.height, 1280);
    assert.equal(atlasHeader.colorType, 6, '图集应为 RGBA PNG');

    // 16 帧序列 + 焦痕
    const expectedKeys: string[] = [];
    for (const side of ['player', 'enemy']) {
      for (let i = 0; i < 8; i += 1) expectedKeys.push(`${side}-f${i}`);
    }
    expectedKeys.push('scorch');
    assert.deepEqual(Object.keys(json.frames).sort(), [...expectedKeys].sort());

    let slot = 0;
    for (const side of ['player', 'enemy']) {
      for (let i = 0; i < 8; i += 1) {
        const key = `${side}-f${i}`;
        const frame = json.frames[key];
        const model = EXPLOSION_ART_FRAMES[i];
        const file = path.join(dir, `explosion-${key}.png`);
        assert(fs.existsSync(file), `缺少 explosion-${key}.png`);
        const header = readPngHeader(file);
        assert.equal(header.width, 256);
        assert.equal(header.height, 256);
        assert.equal(header.colorType, 6, `explosion-${key}.png 应为 RGBA`);
        assert.equal(frame.file, `explosion-${key}.png`);
        assert.equal(frame.side, side);
        assert.equal(frame.index, i);
        assert.equal(frame.key, model.key);
        assert.equal(frame.label, model.label);
        assert.equal(frame.start, model.start);
        assert.equal(frame.end, model.end);
        assert.equal(frame.shockRadiusPct, model.shockRadius);
        assert.equal(frame.fireballRadiusPct, model.fireballRadius);
        near(frame.shockRadiusPx, model.shockRadius * 120, 1e-9);
        near(frame.fireballRadiusPx, model.fireballRadius * 120, 1e-9);
        assert.deepEqual(frame.anchor, { x: 128, y: 128 });
        assert.deepEqual(frame.anchorNorm, { x: 0.5, y: 0.5 });
        assert.deepEqual(frame.frame, {
          x: (slot % 4) * 256,
          y: Math.floor(slot / 4) * 256,
          w: 256,
          h: 256,
        });
        slot += 1;
      }
    }
    // 焦痕占图集第 5 行第 1 格
    const scorchFrame = json.frames.scorch;
    assert.deepEqual(scorchFrame.frame, { x: 0, y: 1024, w: 256, h: 256 });
    const scorchFile = path.join(dir, 'explosion-scorch.png');
    assert(fs.existsSync(scorchFile), '缺少 explosion-scorch.png');
    const scorchHeader = readPngHeader(scorchFile);
    assert.equal(scorchHeader.width, 256);
    assert.equal(scorchHeader.height, 256);
    assert.equal(scorchHeader.colorType, 6, 'explosion-scorch.png 应为 RGBA');

    // 展示总图
    const sheetHeader = readPngHeader(path.join(dir, 'explosions-sheet.png'));
    assert.equal(sheetHeader.width, 1600);
    assert.equal(sheetHeader.height, 1000);
    assert.equal(sheetHeader.colorType, 6);
  });
});
