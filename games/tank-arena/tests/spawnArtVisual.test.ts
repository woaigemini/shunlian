/**
 * 加入战斗与复活美术建模与贴图自动化测试（加入战斗 = 部署入场，复活 = 重返战场）
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 色板：共用材质色与底盘 / 武器 / 基地完全一致，部署金 / 复生翡翠 / 阵营色语义清晰；
 * 2. 横幅：ENGAGE / REDEPLOY 规格、几何嵌套与文案自洽；
 * 3. 加入战斗序列：8 帧 4×2 图集 2048×1024、帧间隔 0.10s、总 0.80s + 保持 0.30s，帧参数随阶段推进；
 * 4. 复活序列：8 帧 4×2 图集、帧间隔 0.11s、总 0.88s + 保持 0.30s，余烬回聚 / 重构 / 闪爆 / 脉冲 / 护盾推进；
 * 5. 复活倒计时环与反馈规则：几何、安全边、progress 映射、世界缩放与复活延迟口径；
 * 6. 模块边界：建模层零 DOM 零 import；贴图层只引用 ./spawnArtModel；预览页 / 构建入口 / 烘焙脚本 / 测试版接入存在；
 * 7. 烘焙产物：10 个 PNG + spawn-atlas.json 与源码规格、图集帧、像素自检数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEPLOY_BANNER_ART,
  DEPLOY_SEQUENCE_ART,
  RESPAWN_BANNER_ART,
  RESPAWN_RING_ART,
  RESPAWN_SEQUENCE_ART,
  SPAWN_ART_ATLAS_HEIGHT,
  SPAWN_ART_ATLAS_WIDTH,
  SPAWN_ART_COLS,
  SPAWN_ART_FACTIONS,
  SPAWN_ART_FILES,
  SPAWN_ART_FRAME_COUNT,
  SPAWN_ART_FRAME_SIZE,
  SPAWN_ART_MASTER_SIZE,
  SPAWN_ART_MAX_RADIUS,
  SPAWN_ART_MODEL,
  SPAWN_ART_PALETTE,
  SPAWN_ART_ROWS,
  SPAWN_ART_SAFE_MARGIN,
  SPAWN_ART_SCALE,
  SPAWN_ART_SIDE_ORDER,
  SPAWN_BANNER_ANCHOR,
  SPAWN_BANNER_HEIGHT,
  SPAWN_BANNER_WIDTH,
  SPAWN_FEEDBACK,
  SPAWN_FLOW_ORDER,
  SPAWN_RESPAWN_DELAY,
  respawnRingFile,
  respawnRingScaleForRadius,
  spawnArtScaleForRadius,
  spawnBannerSpec,
  spawnFlowFile,
  spawnFlowSpec,
  spawnRespawnProgress,
  spawnSequenceFrameAt,
  spawnSequenceFrameProgress,
  spawnSequenceFrameRect,
  spawnSequenceFrameTime,
  spawnSequenceHoldAlpha,
  type SpawnFlowKind,
  type SpawnFlowSpec,
} from '../src/spawnArt/spawnArtModel';
import { CHASSIS_PALETTE } from '../src/chassis/chassisTexture';
import { WEAPON_PALETTE } from '../src/weapons/weaponTexture';
import { BASE_ART_PALETTE } from '../src/baseArt/baseArtTexture';
import { RESPAWN_DELAY } from '../src/game/sim';

import { near, readPngHeader } from './helpers/common';

const root = process.cwd();
const spawnDir = path.join(root, 'public', 'assets', 'spawn');
const HEX_RE = /^#[0-9A-F]{6}$/;

function luma(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
}

function checkFlowProgression(label: string, spec: SpawnFlowSpec, checkEmbers: (frames: typeof spec.frames) => void): void {
  const frames = spec.frames;
  // 主环半径单调外扩，且含描边仍落在最大半径内
  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i];
    assert.ok(f.ringRadius > 0 && f.ringRadius <= 232, `${label} F${i} 主环半径应在 (0, 232]` );
    assert.ok(f.ringRadius + 8 <= SPAWN_ART_MAX_RADIUS, `${label} F${i} 主环含描边不应超过最大半径`);
    if (i > 0) {
      assert.ok(f.ringRadius > frames[i - 1].ringRadius, `${label} 主环半径应逐帧外扩（F${i}）`);
    }
    assert.ok(f.ringAlpha >= 0 && f.ringAlpha <= 1);
    assert.ok(f.flash >= 0 && f.flash <= 1);
    assert.ok(f.coreRadius >= 0 && f.coreRadius <= 66);
    assert.ok(f.shieldRadius === 0 || f.shieldRadius <= 200, `${label} F${i} 护盾半径应 ≤ 200`);
    assert.ok(f.plateOrbit <= 170, `${label} F${i} 装甲轨道半径应 ≤ 170`);
    assert.ok(f.emberRadius <= 228, `${label} F${i} 余烬半径应 ≤ 228`);
    assert.ok(f.emberCount <= 24);
    assert.ok(f.note.length > 10);
  }

  // 闪爆峰值在 F5（index 4）：之前单调上升，之后单调衰减
  assert.equal(spec.flashIndex, 4);
  assert.equal(frames[4].flash, 1);
  for (let i = 1; i <= 4; i += 1) {
    assert.ok(frames[i].flash > frames[i - 1].flash, `${label} 闪爆应在 F${i} 继续增强`);
  }
  for (let i = 5; i < frames.length; i += 1) {
    assert.ok(frames[i].flash < frames[i - 1].flash, `${label} 闪爆应在 F${i} 衰减`);
  }
  assert.equal(frames[frames.length - 1].flash <= 0.1, true);

  // 核心半径峰值在 F5，先增后减
  const peakCore = Math.max(...frames.map((f) => f.coreRadius));
  assert.equal(frames[4].coreRadius, peakCore);
  for (let i = 1; i <= 4; i += 1) {
    assert.ok(frames[i].coreRadius > frames[i - 1].coreRadius, `${label} 核心应逐帧增大（F${i}）`);
  }
  for (let i = 5; i < frames.length; i += 1) {
    assert.ok(frames[i].coreRadius < frames[i - 1].coreRadius, `${label} 核心应在 F${i} 衰减`);
  }

  // 装甲模块：合拢帧 8 块、轨道逐帧向心收束，闪光后归零
  assert.equal(frames[3].plateCount, 8);
  assert.equal(frames[4].plateCount, 8);
  assert.ok(frames[1].plateCount > 0 && frames[1].plateCount < 8);
  assert.ok(frames[1].plateOrbit > frames[2].plateOrbit && frames[2].plateOrbit > frames[3].plateOrbit);
  assert.equal(frames[0].plateCount, 0);
  assert.equal(frames[5].plateCount, 0);
  assert.ok(frames[3].plateAlpha > frames[1].plateAlpha);

  // 护盾：F7 达到峰值（0.95），此前递增
  assert.equal(frames[6].shieldAlpha, 0.95);
  assert.ok(frames[5].shieldAlpha > frames[4].shieldAlpha);
  assert.ok(frames[6].shieldAlpha > frames[5].shieldAlpha);
  assert.ok(frames[7].shieldAlpha < frames[6].shieldAlpha);
  assert.ok(frames[6].shieldRadius > frames[5].shieldRadius);

  // 定位括号：闪光后递减并在末两帧收束归零（入场首帧最强，复活在重构帧最强）
  const classA = Math.max(frames[0].bracketAlpha, frames[3].bracketAlpha);
  assert.equal(Math.max(...frames.map((f) => f.bracketAlpha)), classA);
  for (let i = 5; i < frames.length; i += 1) {
    assert.ok(frames[i].bracketAlpha <= frames[i - 1].bracketAlpha, `${label} F${i} 定位括号应持续收束`);
  }
  assert.equal(frames[6].bracketAlpha, 0, `${label} F7 定位括号应已收束`);
  assert.equal(frames[7].bracketAlpha, 0, `${label} F8 定位括号应已收束`);

  checkEmbers(frames);
}

describe('加入战斗与复活美术建模与规则', () => {
  it('色板：共用材质色与底盘 / 武器 / 基地一致，部署金 / 复生翡翠 / 阵营色语义清晰', () => {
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
      assert.equal(SPAWN_ART_PALETTE[key], CHASSIS_PALETTE[key], `${key} 应与底盘色板一致`);
      assert.equal(SPAWN_ART_PALETTE[key], WEAPON_PALETTE[key], `${key} 应与武器色板一致`);
      assert.equal(SPAWN_ART_PALETTE[key], BASE_ART_PALETTE[key], `${key} 应与基地色板一致`);
    }
    for (const key of [
      'gold',
      'goldLight',
      'goldHot',
      'goldShade',
      'goldDeep',
      'emerald',
      'emeraldLight',
      'emeraldHot',
      'emeraldShade',
      'emeraldDeep',
      'fireWhite',
      'coreHot',
      'player',
      'playerLight',
      'playerDeep',
      'enemy',
      'enemyLight',
      'enemyDeep',
    ] as const) {
      assert.match(SPAWN_ART_PALETTE[key], HEX_RE, `${key} 应为 6 位十六进制色`);
    }
    // 阵营识别色与基地 / 受击 / 终局同口径
    assert.equal(SPAWN_ART_PALETTE.player, '#38BDF8');
    assert.equal(SPAWN_ART_PALETTE.enemy, '#FB7185');
    assert.equal(SPAWN_ART_FACTIONS.player.accent, SPAWN_ART_PALETTE.player);
    assert.equal(SPAWN_ART_FACTIONS.enemy.accent, SPAWN_ART_PALETTE.enemy);
    assert.deepEqual([...SPAWN_ART_SIDE_ORDER], ['player', 'enemy']);

    // 语义色两两可分：部署金 / 复生翡翠 / 天蓝 / 玫红
    const unique = new Set([
      SPAWN_ART_PALETTE.gold,
      SPAWN_ART_PALETTE.emerald,
      SPAWN_ART_PALETTE.player,
      SPAWN_ART_PALETTE.enemy,
    ]);
    assert.equal(unique.size, 4);
    // 亮度阶梯：白热 > 亮金 > 金 > 深金；白热 > 翡翠亮 > 翡翠 > 深翡翠
    assert.ok(luma(SPAWN_ART_PALETTE.fireWhite) > luma(SPAWN_ART_PALETTE.goldLight));
    assert.ok(luma(SPAWN_ART_PALETTE.goldLight) > luma(SPAWN_ART_PALETTE.gold));
    assert.ok(luma(SPAWN_ART_PALETTE.gold) > luma(SPAWN_ART_PALETTE.goldShade));
    assert.ok(luma(SPAWN_ART_PALETTE.goldShade) > luma(SPAWN_ART_PALETTE.goldDeep));
    assert.ok(luma(SPAWN_ART_PALETTE.emeraldLight) > luma(SPAWN_ART_PALETTE.emerald));
    assert.ok(luma(SPAWN_ART_PALETTE.emerald) > luma(SPAWN_ART_PALETTE.emeraldDeep));
  });

  it('横幅：ENGAGE / REDEPLOY 均为 1024×320（母版 512×160 @2×），切角面板与燕尾几何自洽', () => {
    assert.deepEqual([...SPAWN_FLOW_ORDER], ['deploy', 'respawn']);
    assert.equal(spawnBannerSpec('deploy'), DEPLOY_BANNER_ART);
    assert.equal(spawnBannerSpec('respawn'), RESPAWN_BANNER_ART);
    assert.equal(DEPLOY_BANNER_ART.file, 'deploy-banner.png');
    assert.equal(RESPAWN_BANNER_ART.file, 'respawn-banner.png');

    for (const spec of [DEPLOY_BANNER_ART, RESPAWN_BANNER_ART]) {
      assert.equal(spec.masterWidth, 512);
      assert.equal(spec.masterHeight, 160);
      assert.equal(spec.textureWidth, 1024);
      assert.equal(spec.textureHeight, 320);
      assert.equal(spec.scale, 2);
      assert.deepEqual(spec.anchor, { x: 512, y: 160 });
      assert.deepEqual(spec.anchorMaster, { x: 256, y: 80 });
      assert.equal(spec.anchor.x, spec.textureWidth / 2);
      assert.equal(spec.anchor.y, spec.textureHeight / 2);
      assert.equal(spec.plateHalfWidth, 350);
      assert.equal(spec.plateHalfHeight, 108);
      assert.equal(spec.plateCut, 26);
      assert.equal(spec.tailReach, 474);
      assert.equal(spec.tailHalfHeight, 68);
      assert.equal(spec.tailNotch, 32);
      assert.ok(spec.tailReach > spec.plateHalfWidth, '燕尾应伸出主面板两侧');
      assert.ok(spec.tailReach < spec.textureWidth / 2, '燕尾应落在 1024 贴图内');
      assert.ok(spec.tailReach - spec.tailNotch > spec.plateHalfWidth, '燕尾缺口不应切进主面板');
      assert.ok(spec.tailHalfHeight < spec.plateHalfHeight);
      assert.ok(spec.plateHalfHeight < spec.textureHeight / 2, '主面板应完整落在 320 高贴图内');
      assert.ok(spec.plateHalfWidth < spec.textureWidth / 2, '主面板应完整落在 1024 宽贴图内');
      assert.ok(spec.title.length >= 6 && spec.title === spec.title.toUpperCase(), '主标题应为大写英文');
      assert.ok(spec.subtitle.length > 4 && spec.micro.includes('//'));
      assert.ok(spec.titleFontSize >= 70 && spec.titleFontSize <= 110);
      assert.ok(spec.titleTracking >= 8);
      assert.ok(spec.designNote.length > 30 && spec.usage.length > 20);
      assert.equal(spec.accentKey === 'gold' || spec.accentKey === 'emerald', true);
    }

    // 加入战斗 = 部署金 + 中文「加入战斗」；复活 = 复生翡翠 + 「复活」
    assert.equal(DEPLOY_BANNER_ART.accentKey, 'gold');
    assert.equal(DEPLOY_BANNER_ART.title, 'ENGAGE');
    assert.ok(DEPLOY_BANNER_ART.subtitle.includes('加入战斗'));
    assert.ok(DEPLOY_BANNER_ART.subtitle.includes('BATTLE START'));
    assert.equal(RESPAWN_BANNER_ART.accentKey, 'emerald');
    assert.equal(RESPAWN_BANNER_ART.title, 'REDEPLOY');
    assert.ok(RESPAWN_BANNER_ART.subtitle.includes('复活'));
    assert.ok(RESPAWN_BANNER_ART.subtitle.includes('重返战场'));
    // REDEPLOY 字符更长：字号应小于 ENGAGE，避免溢出主面板
    assert.ok(RESPAWN_BANNER_ART.titleFontSize < DEPLOY_BANNER_ART.titleFontSize);
    assert.ok(RESPAWN_BANNER_ART.title.length > DEPLOY_BANNER_ART.title.length);
  });

  it('加入战斗序列：8 帧 4×2 图集 2048×1024，0.10s/帧、总 0.80s + 保持 0.30s，帧参数随部署阶段推进', () => {
    const seq = DEPLOY_SEQUENCE_ART;
    assert.equal(seq.kind, 'deploy');
    assert.equal(seq.filePlayer, 'deploy-sequence-player.png');
    assert.equal(seq.fileEnemy, 'deploy-sequence-enemy.png');
    assert.equal(spawnFlowFile('deploy', 'player'), seq.filePlayer);
    assert.equal(spawnFlowFile('deploy', 'enemy'), seq.fileEnemy);
    assert.equal(spawnFlowSpec('deploy'), seq);

    assert.equal(seq.cols, 4);
    assert.equal(seq.rows, 2);
    assert.equal(seq.frameCount, 8);
    assert.equal(SPAWN_ART_FRAME_COUNT, 8);
    assert.equal(seq.frameSize, 512);
    assert.equal(SPAWN_ART_FRAME_SIZE, 512);
    assert.equal(seq.masterSize, 256);
    assert.equal(SPAWN_ART_MASTER_SIZE, 256);
    assert.equal(seq.scale, SPAWN_ART_SCALE);
    assert.equal(seq.scale, 2);
    assert.equal(seq.atlasWidth, 2048);
    assert.equal(seq.atlasHeight, 1024);
    assert.equal(SPAWN_ART_ATLAS_WIDTH, 2048);
    assert.equal(SPAWN_ART_ATLAS_HEIGHT, 1024);
    assert.equal(SPAWN_ART_COLS, 4);
    assert.equal(SPAWN_ART_ROWS, 2);
    assert.equal(seq.cols * seq.frameSize, seq.atlasWidth);
    assert.equal(seq.rows * seq.frameSize, seq.atlasHeight);
    assert.deepEqual(seq.anchor, { x: 256, y: 256 });
    assert.deepEqual(seq.anchorMaster, { x: 128, y: 128 });
    assert.equal(seq.frameDuration, 0.1);
    assert.equal(seq.totalDuration, 0.8);
    assert.equal(seq.hold, 0.3);
    near(seq.totalDuration, seq.frameDuration * seq.frameCount, 1e-12);
    near(seq.life, seq.totalDuration + seq.hold, 1e-12);
    assert.equal(seq.life, 1.1);
    assert.equal(seq.maxRadius, SPAWN_ART_MAX_RADIUS);
    assert.equal(seq.safeMargin, SPAWN_ART_SAFE_MARGIN);
    assert.equal(seq.maxRadius, 240);
    assert.equal(seq.safeMargin, 12);
    assert.ok(seq.maxRadius + seq.safeMargin <= seq.frameSize / 2, '最大半径 + 安全边应落在 512 帧内');
    assert.equal(seq.frames.length, 8);
    assert.deepEqual(
      seq.frames.map((f) => f.index),
      [0, 1, 2, 3, 4, 5, 6, 7],
    );
    assert.deepEqual(
      seq.frames.map((f) => f.time),
      [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
    );
    assert.deepEqual(
      seq.frames.map((f) => f.key),
      ['lock', 'scan', 'beam', 'assemble', 'flash', 'shock', 'shield', 'ready'],
    );
    for (const f of seq.frames) assert.equal(f.time, spawnSequenceFrameTime('deploy', f.index));

    checkFlowProgression('加入战斗', seq, (frames) => {
      // 扫描扇面峰值在 F2，空投光束峰值在 F3；闪爆后均归零
      assert.equal(frames[1].scanAlpha, 0.9);
      assert.ok(frames[1].scanAlpha > frames[0].scanAlpha && frames[1].scanAlpha > frames[2].scanAlpha);
      assert.equal(frames[2].beamAlpha, 0.95);
      assert.ok(frames[2].beamAlpha > frames[1].beamAlpha && frames[2].beamAlpha > frames[3].beamAlpha);
      assert.equal(frames[4].beamAlpha, 0.12);
      for (let i = 5; i < frames.length; i += 1) assert.equal(frames[i].beamAlpha, 0, `F${i} 光束应归零`);
      // 空投光束是加入战斗专属语言：复活序列 beam 峰值 ≤ 0.5
      assert.ok(frames[2].beamAlpha > 0.8);
    });
  });

  it('复活序列：8 帧 4×2 图集，0.11s/帧、总 0.88s + 保持 0.30s，余烬回聚 / 重构 / 闪爆 / 脉冲 / 护盾推进', () => {
    const seq = RESPAWN_SEQUENCE_ART;
    assert.equal(seq.kind, 'respawn');
    assert.equal(seq.filePlayer, 'respawn-sequence-player.png');
    assert.equal(seq.fileEnemy, 'respawn-sequence-enemy.png');
    assert.equal(spawnFlowFile('respawn', 'player'), seq.filePlayer);
    assert.equal(spawnFlowFile('respawn', 'enemy'), seq.fileEnemy);
    assert.equal(spawnFlowSpec('respawn'), seq);

    assert.equal(seq.cols, 4);
    assert.equal(seq.rows, 2);
    assert.equal(seq.frameCount, 8);
    assert.equal(seq.frameSize, 512);
    assert.equal(seq.atlasWidth, 2048);
    assert.equal(seq.atlasHeight, 1024);
    assert.deepEqual(seq.anchor, { x: 256, y: 256 });
    assert.equal(seq.frameDuration, 0.11);
    assert.equal(seq.totalDuration, 0.88);
    assert.equal(seq.hold, 0.3);
    near(seq.totalDuration, seq.frameDuration * seq.frameCount, 1e-12);
    near(seq.life, seq.totalDuration + seq.hold, 1e-12);
    assert.equal(seq.life, 1.18);
    assert.equal(seq.maxRadius, SPAWN_ART_MAX_RADIUS);
    assert.equal(seq.safeMargin, SPAWN_ART_SAFE_MARGIN);
    assert.equal(seq.frames.length, 8);
    assert.deepEqual(
      seq.frames.map((f) => f.key),
      ['embers', 'gather', 'core', 'rebuild', 'flash', 'pulse', 'shield', 'ready'],
    );
    assert.deepEqual(
      seq.frames.map((f) => f.time),
      [0, 0.11, 0.22, 0.33, 0.44, 0.55, 0.66, 0.77],
    );
    for (const f of seq.frames) assert.equal(f.time, spawnSequenceFrameTime('respawn', f.index));

    checkFlowProgression('复活', seq, (frames) => {
      // 余烬回聚：闪爆前分布半径逐帧向心收束，闪爆后向外推散
      for (let i = 1; i <= 3; i += 1) {
        assert.ok(frames[i].emberRadius < frames[i - 1].emberRadius, `余烬应逐帧向心收束（F${i}）`);
      }
      assert.ok(frames[4].emberRadius > frames[3].emberRadius, '闪爆帧余烬重新外扩');
      assert.ok(frames[5].emberRadius > frames[4].emberRadius);
      // 余烬数量：回聚阶段最多，末帧最少
      assert.ok(frames[1].emberCount >= 20);
      assert.ok(frames[7].emberCount < frames[1].emberCount);
      // 复活 / 入场共用护盾峰值 0.95
      assert.equal(frames[6].shieldAlpha, 0.95);
    });
  });

  it('复活倒计时环与反馈规则：几何 / 安全边 / 缩放 / 倒计时进度 / 末帧淡出纯函数正确', () => {
    const ring = RESPAWN_RING_ART;
    assert.equal(ring.filePlayer, 'respawn-ring-player.png');
    assert.equal(ring.fileEnemy, 'respawn-ring-enemy.png');
    assert.equal(respawnRingFile('player'), ring.filePlayer);
    assert.equal(respawnRingFile('enemy'), ring.fileEnemy);
    assert.equal(ring.masterSize, 256);
    assert.equal(ring.textureSize, 512);
    assert.equal(ring.scale, 2);
    assert.deepEqual(ring.anchor, { x: 256, y: 256 });
    assert.deepEqual(ring.anchorMaster, { x: 128, y: 128 });
    assert.equal(ring.outerRadius, 224);
    assert.equal(ring.ringWidth, 13);
    assert.equal(ring.tickCount, 24);
    assert.equal(ring.tickInner, 184);
    assert.equal(ring.tickOuter, 204);
    assert.ok(ring.tickOuter < ring.outerRadius - ring.ringWidth, '刻度应落在外环内侧');
    assert.equal(ring.innerRingRadius, 154);
    assert.ok(ring.innerRingRadius < ring.tickInner);
    assert.equal(ring.coreDiamondRadius, 36);
    assert.equal(ring.coreInnerRadius, 15);
    assert.ok(ring.coreInnerRadius < ring.coreDiamondRadius);
    assert.equal(ring.maxRadius, 236);
    assert.equal(ring.safeMargin, 12);
    assert.ok(ring.outerRadius + ring.ringWidth / 2 + 4 <= ring.maxRadius, '外环含缝边应落在最大半径内');
    assert.ok(ring.maxRadius + ring.safeMargin <= ring.textureSize / 2, '最大半径 + 安全边应落在 512 贴图内');

    // 反馈规则口径
    const fb = SPAWN_FEEDBACK;
    assert.equal(fb.deploySequenceLife, DEPLOY_SEQUENCE_ART.life);
    assert.equal(fb.respawnSequenceLife, RESPAWN_SEQUENCE_ART.life);
    assert.ok(fb.deployBannerLife > fb.deploySequenceLife);
    assert.ok(fb.respawnBannerLife > fb.respawnSequenceLife);
    assert.ok(fb.deployBannerLife > fb.respawnBannerLife, '加入战斗横幅停留略长于复活横幅');
    assert.ok(fb.bannerEnterTime > 0 && fb.bannerEnterTime < 0.6);
    assert.ok(fb.bannerExitTime > 0 && fb.bannerExitTime < 0.8);
    assert.ok(fb.bannerWidthRatio > 0 && fb.bannerWidthRatio <= 0.6);
    assert.ok(fb.bannerMaxWidth >= 480 && fb.respawnBannerMaxWidth >= 420);
    assert.ok(fb.respawnBannerWidthRatio < fb.bannerWidthRatio);
    assert.ok(fb.deploySequenceRadiusCells >= 2.5 && fb.deploySequenceRadiusCells <= 4);
    assert.equal(fb.deploySequenceRadiusCells, fb.respawnSequenceRadiusCells);
    assert.ok(fb.respawnRingRadiusCells >= 2.2 && fb.respawnRingRadiusCells <= 3);
    assert.equal(fb.respawnDelay, SPAWN_RESPAWN_DELAY);
    assert.equal(fb.respawnDelay, 4);
    assert.equal(SPAWN_RESPAWN_DELAY, RESPAWN_DELAY, '倒计时口径应与整合版 RESPAWN_DELAY 一致');

    // 整体元信息
    assert.equal(SPAWN_ART_MODEL.frameCount, 8);
    assert.equal(SPAWN_ART_MODEL.banner.width, 1024);
    assert.equal(SPAWN_ART_MODEL.banner.height, 320);
    assert.equal(SPAWN_ART_MODEL.ring.size, 512);
    assert.equal(SPAWN_ART_MODEL.ring.outerRadius, 224);
    assert.equal(SPAWN_ART_MODEL.feedback, SPAWN_FEEDBACK);

    // 世界缩放纯函数：最大半径 240 映射为 radiusCells 格
    near(spawnArtScaleForRadius(6, 40), 1, 1e-12);
    near(spawnArtScaleForRadius(3, 20), 0.25, 1e-12);
    near(spawnArtScaleForRadius(3.4, 32), (3.4 * 32) / 240, 1e-12);
    assert.equal(spawnArtScaleForRadius(0, 32), 0);
    assert.equal(spawnArtScaleForRadius(-2, 32), 0);
    assert.equal(spawnArtScaleForRadius(Number.NaN, 32), 0);
    near(respawnRingScaleForRadius(4, 56), 1, 1e-12);
    near(respawnRingScaleForRadius(2.6, 32), (2.6 * 32) / 224, 1e-12);
    assert.equal(respawnRingScaleForRadius(0, 32), 0);
    assert.equal(respawnRingScaleForRadius(3, Number.NaN), 0);

    // 时间 → 帧序号 / 帧起点
    assert.equal(spawnSequenceFrameAt('deploy', -1), 0);
    assert.equal(spawnSequenceFrameAt('deploy', 0), 0);
    assert.equal(spawnSequenceFrameAt('deploy', 0.099), 0);
    assert.equal(spawnSequenceFrameAt('deploy', 0.1), 1);
    assert.equal(spawnSequenceFrameAt('deploy', 0.4), 4);
    assert.equal(spawnSequenceFrameAt('deploy', 0.79), 7);
    assert.equal(spawnSequenceFrameAt('deploy', 0.8), 7, '越过总时长后夹紧到末帧');
    assert.equal(spawnSequenceFrameAt('deploy', 99), 7);
    assert.equal(spawnSequenceFrameAt('deploy', Number.NaN), 0);
    assert.equal(spawnSequenceFrameAt('respawn', 0.439), 3);
    assert.equal(spawnSequenceFrameAt('respawn', 0.44), 4);
    assert.equal(spawnSequenceFrameAt('respawn', 0.88), 7);

    assert.equal(spawnSequenceFrameTime('deploy', -3), 0);
    assert.equal(spawnSequenceFrameTime('deploy', 3), 0.3);
    assert.equal(spawnSequenceFrameTime('deploy', 7), 0.7);
    assert.equal(spawnSequenceFrameTime('deploy', 99), 0.7);
    assert.equal(spawnSequenceFrameTime('deploy', Number.NaN), 0);
    assert.equal(spawnSequenceFrameTime('respawn', 5), 0.55);

    // 图集帧矩形：行优先 4×2，互不重叠且全部落在 2048×1024 内
    const seen = new Set<string>();
    for (let i = 0; i < 8; i += 1) {
      const r = spawnSequenceFrameRect(i);
      assert.equal(r.w, 512);
      assert.equal(r.h, 512);
      assert.equal(r.x, (i % 4) * 512);
      assert.equal(r.y, Math.floor(i / 4) * 512);
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= 2048 && r.y + r.h <= 1024);
      const key = `${r.x},${r.y}`;
      assert.equal(seen.has(key), false);
      seen.add(key);
    }
    assert.deepEqual(spawnSequenceFrameRect(0), { x: 0, y: 0, w: 512, h: 512 });
    assert.deepEqual(spawnSequenceFrameRect(3), { x: 1536, y: 0, w: 512, h: 512 });
    assert.deepEqual(spawnSequenceFrameRect(4), { x: 0, y: 512, w: 512, h: 512 });
    assert.deepEqual(spawnSequenceFrameRect(7), { x: 1536, y: 512, w: 512, h: 512 });
    assert.deepEqual(spawnSequenceFrameRect(99), { x: 1536, y: 512, w: 512, h: 512 });

    // 归一化进度
    assert.equal(spawnSequenceFrameProgress(0), 0);
    near(spawnSequenceFrameProgress(4), 4 / 7, 1e-12);
    assert.equal(spawnSequenceFrameProgress(7), 1);

    // 末帧保持淡出：总时长内 1，保持期内线性 1 → 0，超时 0
    assert.equal(spawnSequenceHoldAlpha('deploy', 0), 1);
    assert.equal(spawnSequenceHoldAlpha('deploy', 0.8), 1);
    near(spawnSequenceHoldAlpha('deploy', 0.95), 0.5, 1e-9);
    assert.equal(spawnSequenceHoldAlpha('deploy', 1.1), 0);
    assert.equal(spawnSequenceHoldAlpha('deploy', 5), 0);
    assert.equal(spawnSequenceHoldAlpha('deploy', Number.NaN), 1);
    assert.equal(spawnSequenceHoldAlpha('respawn', 0.88), 1);
    near(spawnSequenceHoldAlpha('respawn', 1.03), 0.5, 1e-9);
    assert.equal(spawnSequenceHoldAlpha('respawn', 1.18), 0);

    // 复活倒计时进度：剩余时间 / 延迟 → 1 → 0
    assert.equal(spawnRespawnProgress(4, 4), 1);
    assert.equal(spawnRespawnProgress(2, 4), 0.5);
    assert.equal(spawnRespawnProgress(0, 4), 0);
    assert.equal(spawnRespawnProgress(6, 4), 1);
    assert.equal(spawnRespawnProgress(-1, 4), 0);
    assert.equal(spawnRespawnProgress(2), 0.5);
    assert.equal(spawnRespawnProgress(Number.NaN, 4), 0);
    assert.equal(spawnRespawnProgress(2, 0), 0.5);
  });

  it('模块边界与接入：建模层零 DOM 零 import，贴图层仅引用模型，预览页 / 构建入口 / 烘焙脚本 / 测试版接入齐全', () => {
    const dir = path.join(root, 'src', 'spawnArt');
    const modelCode = fs.readFileSync(path.join(dir, 'spawnArtModel.ts'), 'utf8');
    const modelImports = [...modelCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.equal(modelImports.length, 0, `spawnArtModel.ts 应为纯数据模块，不应 import：${modelImports.join(', ')}`);
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'spawnArtTexture.ts'), 'utf8');
    const textureImports = [...textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual(textureImports, ['./spawnArtModel'], '贴图层只应引用 ./spawnArtModel');
    assert.equal(/from\s*['"]\.\.\/(game|unit|mapRenderer|base|baseAudio|weapons|chassis|turret)/.test(textureCode), false);
    assert.equal(/new\s+AudioContext/.test(textureCode), false);

    const indexCode = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './spawnArtModel'"));
    assert.ok(indexCode.includes("export * from './spawnArtTexture'"));

    // 纯数据模型在无 DOM 的 Node 环境可直接使用
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined');
    assert.equal(DEPLOY_SEQUENCE_ART.frames[4].key, 'flash');
    assert.equal(RESPAWN_SEQUENCE_ART.frames[0].key, 'embers');

    // 预览页（开发资料，不参与成品构建） / 就绪标记 / 烘焙脚本
    const previewHtml = path.join(root, 'spawn-preview.html');
    assert.ok(fs.existsSync(previewHtml), '缺少 spawn-preview.html');
    const html = fs.readFileSync(previewHtml, 'utf8');
    assert.ok(html.includes('id="stage-canvas"'));
    assert.ok(html.includes('id="ring-canvas"'));
    assert.ok(html.includes('/src/spawnArt/preview.ts'));
    assert.ok(html.includes('加入战斗'));
    assert.ok(html.includes('复活'));
    assert.ok(html.includes('/assets/spawn/deploy-banner.png'));
    assert.ok(html.includes('/assets/spawn/respawn-banner.png'));
    const previewTs = fs.readFileSync(path.join(dir, 'preview.ts'), 'utf8');
    assert.ok(previewTs.includes('__spawnPreviewReady'));

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    assert.equal(pkg.scripts?.['bake:spawn'], 'node scripts/bake-spawn-art.mjs');

    // 战斗接入（GameApp）：入场触发、复活事件、倒计时环、序列帧、横幅
    const gameCode = fs.readFileSync(path.join(root, 'src', 'game', 'GameApp.ts'), 'utf8');
    assert.ok(gameCode.includes("from '../spawnArt'"), 'GameApp 应引用 spawnArt 美术模块');
    assert.ok(gameCode.includes('triggerDeployFx'), 'GameApp 缺少加入战斗入场触发');
    assert.ok(gameCode.includes('paintDeploySequenceFrame'), 'GameApp 缺少部署序列帧绘制');
    assert.ok(gameCode.includes('paintRespawnSequenceFrame'), 'GameApp 缺少复活序列帧绘制');
    assert.ok(gameCode.includes('paintSpawnRing'), 'GameApp 缺少倒计时环 / 信标环绘制');
    assert.ok(gameCode.includes('drawSpawnBanner'), 'GameApp 缺少入场 / 复活横幅绘制');
    assert.ok(gameCode.includes("kind: 'respawn'"), 'GameApp 复活事件应推入复活序列');
  });

  it('烘焙产物：10 个 PNG 尺寸 / RGBA 与 spawn-atlas.json 元数据、像素自检一致', () => {
    const jsonPath = path.join(spawnDir, 'spawn-atlas.json');
    assert.ok(fs.existsSync(jsonPath), '缺少 spawn-atlas.json，请先运行 npm run bake:spawn');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    // 元数据
    assert.equal(json.meta.generator, 'scripts/bake-spawn-art.mjs');
    assert.equal(json.meta.command, 'npm run bake:spawn');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.sheet, { file: 'spawn-sheet.png', width: 1800, height: 1200 });
    assert.equal(json.meta.frameSize, 512);
    assert.equal(json.meta.masterSize, 256);
    assert.equal(json.meta.scale, 2);
    assert.equal(json.meta.cols, 4);
    assert.equal(json.meta.rows, 2);
    assert.equal(json.meta.frameCount, 8);
    assert.deepEqual(json.palette, { ...SPAWN_ART_PALETTE });

    // 横幅规格与源码同口径
    for (const kind of ['deploy', 'respawn'] as const) {
      const src = kind === 'deploy' ? DEPLOY_BANNER_ART : RESPAWN_BANNER_ART;
      const out = json.banners[kind];
      assert.equal(out.file, src.file);
      assert.equal(out.width, src.textureWidth);
      assert.equal(out.height, src.textureHeight);
      assert.equal(out.masterWidth, src.masterWidth);
      assert.equal(out.masterHeight, src.masterHeight);
      assert.equal(out.scale, src.scale);
      assert.deepEqual(out.anchor, src.anchor);
      assert.deepEqual(out.anchorMaster, src.anchorMaster);
      assert.equal(out.plateHalfWidth, src.plateHalfWidth);
      assert.equal(out.plateHalfHeight, src.plateHalfHeight);
      assert.equal(out.plateCut, src.plateCut);
      assert.equal(out.tailReach, src.tailReach);
      assert.equal(out.tailHalfHeight, src.tailHalfHeight);
      assert.equal(out.tailNotch, src.tailNotch);
      assert.equal(out.title, src.title);
      assert.equal(out.subtitle, src.subtitle);
      assert.equal(out.micro, src.micro);
      assert.equal(out.titleFontSize, src.titleFontSize);
      assert.equal(out.titleTracking, src.titleTracking);
      assert.equal(out.accentKey, src.accentKey);
    }

    // 序列规格与源码同口径
    for (const kind of ['deploy', 'respawn'] as const) {
      const src = kind === 'deploy' ? DEPLOY_SEQUENCE_ART : RESPAWN_SEQUENCE_ART;
      const out = json.sequences[kind];
      assert.equal(out.kind, src.kind);
      assert.equal(out.filePlayer, src.filePlayer);
      assert.equal(out.fileEnemy, src.fileEnemy);
      assert.equal(out.cols, 4);
      assert.equal(out.rows, 2);
      assert.equal(out.frameCount, 8);
      assert.equal(out.frameSize, 512);
      assert.equal(out.masterSize, 256);
      assert.equal(out.scale, 2);
      assert.equal(out.width, 2048);
      assert.equal(out.height, 1024);
      assert.deepEqual(out.anchor, src.anchor);
      assert.deepEqual(out.anchorMaster, src.anchorMaster);
      assert.equal(out.frameDuration, src.frameDuration);
      assert.equal(out.totalDuration, src.totalDuration);
      assert.equal(out.hold, src.hold);
      assert.equal(out.life, src.life);
      assert.equal(out.maxRadius, src.maxRadius);
      assert.equal(out.safeMargin, src.safeMargin);
      assert.equal(out.flashIndex, src.flashIndex);
      assert.equal(out.frames.length, 8);
      for (const [i, frame] of out.frames.entries()) {
        const fsrc = src.frames[i];
        assert.equal(frame.index, i);
        assert.equal(frame.key, fsrc.key);
        assert.equal(frame.label, fsrc.label);
        assert.equal(frame.nameEn, fsrc.nameEn);
        assert.equal(frame.time, fsrc.time);
        assert.equal(frame.flash, fsrc.flash);
        assert.equal(frame.coreRadius, fsrc.coreRadius);
        assert.equal(frame.coreAlpha, fsrc.coreAlpha);
        assert.equal(frame.ringRadius, fsrc.ringRadius);
        assert.equal(frame.ringAlpha, fsrc.ringAlpha);
        assert.equal(frame.ringSegments, fsrc.ringSegments);
        assert.equal(frame.plateCount, fsrc.plateCount);
        assert.equal(frame.plateOrbit, fsrc.plateOrbit);
        assert.equal(frame.plateAlpha, fsrc.plateAlpha);
        assert.equal(frame.bracketAlpha, fsrc.bracketAlpha);
        assert.equal(frame.scanAlpha, fsrc.scanAlpha);
        assert.equal(frame.beamAlpha, fsrc.beamAlpha);
        assert.equal(frame.shieldRadius, fsrc.shieldRadius);
        assert.equal(frame.shieldAlpha, fsrc.shieldAlpha);
        assert.equal(frame.emberCount, fsrc.emberCount);
        assert.equal(frame.emberRadius, fsrc.emberRadius);
        assert.equal(frame.emberAlpha, fsrc.emberAlpha);
        assert.deepEqual(frame.frame, spawnSequenceFrameRect(i));
      }
    }

    // 倒计时环与文件清单
    const ring = json.ring;
    assert.equal(ring.filePlayer, RESPAWN_RING_ART.filePlayer);
    assert.equal(ring.fileEnemy, RESPAWN_RING_ART.fileEnemy);
    assert.equal(ring.width, 512);
    assert.equal(ring.height, 512);
    assert.equal(ring.masterSize, 256);
    assert.equal(ring.scale, 2);
    assert.deepEqual(ring.anchor, RESPAWN_RING_ART.anchor);
    assert.deepEqual(ring.anchorMaster, RESPAWN_RING_ART.anchorMaster);
    assert.equal(ring.outerRadius, RESPAWN_RING_ART.outerRadius);
    assert.equal(ring.maxRadius, RESPAWN_RING_ART.maxRadius);
    assert.equal(ring.safeMargin, RESPAWN_RING_ART.safeMargin);
    assert.deepEqual(json.files, JSON.parse(JSON.stringify(SPAWN_ART_FILES)));

    // 文件清单齐全
    const files = SPAWN_ART_FILES.map((f) => f.file);
    for (const required of [
      'deploy-banner.png',
      'respawn-banner.png',
      'deploy-sequence-player.png',
      'deploy-sequence-enemy.png',
      'respawn-sequence-player.png',
      'respawn-sequence-enemy.png',
      'respawn-ring-player.png',
      'respawn-ring-enemy.png',
      'spawn-atlas.json',
      'spawn-sheet.png',
    ]) {
      assert.ok(files.includes(required), `文件清单缺少 ${required}`);
    }
    assert.equal(SPAWN_ART_FILES.length, 10);

    // PNG 文件头与体积
    const expectations: Array<[string, number, number, number]> = [
      ['deploy-banner.png', 1024, 320, 80 * 1024],
      ['respawn-banner.png', 1024, 320, 80 * 1024],
      ['deploy-sequence-player.png', 2048, 1024, 400 * 1024],
      ['deploy-sequence-enemy.png', 2048, 1024, 400 * 1024],
      ['respawn-sequence-player.png', 2048, 1024, 400 * 1024],
      ['respawn-sequence-enemy.png', 2048, 1024, 400 * 1024],
      ['respawn-ring-player.png', 512, 512, 80 * 1024],
      ['respawn-ring-enemy.png', 512, 512, 80 * 1024],
      ['spawn-sheet.png', 1800, 1200, 300 * 1024],
    ];
    for (const [file, width, height, minBytes] of expectations) {
      const full = path.join(spawnDir, file);
      assert.ok(fs.existsSync(full), `缺少烘焙产物 ${file}`);
      const header = readPngHeader(full);
      assert.equal(header.width, width, `${file} 宽度不符`);
      assert.equal(header.height, height, `${file} 高度不符`);
      assert.equal(header.bitDepth, 8);
      assert.equal(header.colorType, 6, `${file} 应为 RGBA PNG`);
      const bytes = fs.statSync(full).size;
      assert.ok(bytes >= minBytes, `${file} 体积过小（${bytes} B < ${minBytes} B）`);
    }

    // 持久化的像素自检结果
    const stats = json.stats;
    for (const kind of ['deploy', 'respawn'] as const) {
      const b = stats.banners[kind];
      assert.ok(b.opaque > 150000, `${kind} 横幅不透明像素过少`);
      assert.ok(b.cornerAlpha.every((a: number) => a === 0), `${kind} 横幅四角应全透明`);
      assert.equal(b.inside, true, `${kind} 横幅应完整落在安全边内`);
      assert.ok(b.centerAlpha > 200, `${kind} 横幅中心应可见`);
    }
    for (const side of ['player', 'enemy'] as const) {
      const r = stats.rings[side];
      assert.ok(r.opaque > 70000, `${side} 倒计时环不透明像素过少`);
      assert.ok(r.cornerAlpha.every((a: number) => a === 0), `${side} 倒计时环四角应全透明`);
      assert.equal(r.inside, true, `${side} 倒计时环应完整落在安全边内`);
      assert.ok(r.maxAlpha > 220);
      assert.ok(Math.abs(r.center.x - 256) <= 10 && Math.abs(r.center.y - 256) <= 10, `${side} 倒计时环应居中`);
    }
    for (const key of ['deploy_player', 'deploy_enemy', 'respawn_player', 'respawn_enemy']) {
      const frames = stats.frames[key];
      assert.equal(frames.length, 8, `${key} 应有 8 帧自检数据`);
      for (const [i, f] of frames.entries()) {
        assert.ok(f.opaque > 1500, `${key} 第 ${i} 帧不透明像素过少`);
        assert.ok(f.cornerAlpha.every((a: number) => a === 0), `${key} 第 ${i} 帧四角应全透明`);
        assert.equal(f.inside, true, `${key} 第 ${i} 帧应完整落在安全边内`);
        assert.ok(f.maxAlpha > 200, `${key} 第 ${i} 帧应有足够亮的核心`);
        assert.ok(
          Math.abs(f.center.x - 256) <= 28 && Math.abs(f.center.y - 256) <= 28,
          `${key} 第 ${i} 帧重心应居中（实际 ${f.center.x.toFixed(1)}, ${f.center.y.toFixed(1)}）`,
        );
      }
      assert.equal(stats.diffs[key].length, 7);
      for (const d of stats.diffs[key]) {
        assert.ok(d.pixels > 9000, `${key} 帧 ${d.pair[0]}→${d.pair[1]} 差异过小（${d.pixels}）`);
      }
      assert.ok(stats.firstLast[key] > 30000, `${key} 首末帧差异应足够大（${stats.firstLast[key]}）`);
    }
  });
});
