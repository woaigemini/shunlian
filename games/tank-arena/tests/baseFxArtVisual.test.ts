/**
 * 基地受击与爆炸美术自动化测试（Node 环境，无 DOM / Canvas 依赖）
 *
 * 1. 建模尺寸与 src/base / baseArt 同口径：128 母版、锚点 (64,64)、512 @4×、安全半径 60 = 1.5 格 = 核心半径；
 * 2. 受击爆点 / 炮塔殉爆 / 阶段跃迁 / 环境战损 / 爆炸 8 帧 / 焦痕的数值约束与色板同源；
 * 3. 纯函数：击穿判定、贴图 key、阶段跃迁档位映射、爆炸帧查找 / 图集矩形 / 末帧淡出、焦痕余温冷却；
 * 4. BaseFxController 行为：受击 / 阶段跃迁 / 炮塔殉爆 / 基地殉爆 / 震动 / 血条闪白 / 环境粒子 / 焦痕 / 重置；
 * 5. 模块依赖白名单（建模层与控制器零 DOM）；
 * 6. 烘焙 PNG 与 base-fx-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { BASE_SPEC } from '../src/base';
import { BASE_ART_PX_PER_CELL } from '../src/baseArt/baseArtModel';
import { BASE_ART_PALETTE } from '../src/baseArt/baseArtTexture';
import {
  BASE_AMBIENT_RULES,
  BASE_BREACH_ORDER,
  BASE_BREACH_STATES,
  BASE_EXPLOSION_ANCHOR,
  BASE_EXPLOSION_ATLAS_HEIGHT,
  BASE_EXPLOSION_ATLAS_WIDTH,
  BASE_EXPLOSION_COLS,
  BASE_EXPLOSION_FRAME_COUNT,
  BASE_EXPLOSION_FRAME_DURATION,
  BASE_EXPLOSION_FRAME_SIZE,
  BASE_EXPLOSION_FRAMES,
  BASE_EXPLOSION_HOLD,
  BASE_EXPLOSION_LIFE,
  BASE_EXPLOSION_MAX_RADIUS,
  BASE_EXPLOSION_ROWS,
  BASE_EXPLOSION_SAFE_MARGIN,
  BASE_EXPLOSION_SPEC,
  BASE_EXPLOSION_TOTAL_DURATION,
  BASE_FX_ANCHOR,
  BASE_FX_CORE_RADIUS_PX,
  BASE_FX_FACTIONS,
  BASE_FX_FEEDBACK,
  BASE_FX_FILES,
  BASE_FX_FOOTPRINT_RADIUS_PX,
  BASE_FX_MASTER_SIZE,
  BASE_FX_MODEL,
  BASE_FX_PALETTE,
  BASE_FX_PX_PER_CELL,
  BASE_FX_SAFE_RADIUS,
  BASE_FX_SPRITES,
  BASE_FX_TEXTURE_SCALE,
  BASE_FX_TEXTURE_SIZE,
  BASE_HIT_IMPACTS,
  BASE_HIT_KIND_ORDER,
  BASE_SCORCH_ANCHOR,
  BASE_SCORCH_CRACK_COUNT,
  BASE_SCORCH_HOT_CRACK_COUNT,
  BASE_SCORCH_MAX_RADIUS,
  BASE_SCORCH_SHARD_COUNT,
  BASE_SCORCH_SIZE,
  BASE_SCORCH_SPEC,
  BASE_TURRET_BURST,
  baseAmbientRule,
  baseBreachLevelFor,
  baseExplosionFrameAt,
  baseExplosionFrameProgress,
  baseExplosionFrameRect,
  baseExplosionFrameTime,
  baseExplosionHoldAlpha,
  baseFxShakeFor,
  baseHitImpactLife,
  baseHitImpactScale,
  baseHitKindFor,
  baseHitSpriteKey,
  baseScorchHeat,
} from '../src/baseFxArt/baseFxArtModel';
import { BaseFxController, type BaseAmbientSource } from '../src/baseFxArt/baseFxController';
import { BASE_FX_TEXTURE_META } from '../src/baseFxArt/baseFxArtTexture';

import { near, readPngHeader } from './helpers/common';

const root = process.cwd();

function readIfExists(p: string): string {
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
}

function collectImports(code: string): string[] {
  return Array.from(code.matchAll(/from\s*['"]([^'"]+)['"]/g)).map((m) => m[1]);
}

describe('基地受击与爆炸美术建模与规则', () => {
  it('母版比例与 src/base / baseArt 同口径：128 母版、锚点 (64,64)、512 @4×、安全半径 60', () => {
    assert.equal(BASE_FX_PX_PER_CELL, 40);
    assert.equal(BASE_FX_PX_PER_CELL, BASE_ART_PX_PER_CELL);
    assert.equal(BASE_FX_MASTER_SIZE, 128);
    assert.deepEqual([...BASE_FX_ANCHOR], [64, 64]);
    assert.equal(BASE_FX_TEXTURE_SIZE, 512);
    assert.equal(BASE_FX_TEXTURE_SCALE, 4);
    assert.equal(BASE_FX_SAFE_RADIUS, 60);

    // 安全半径 = 基地核心半径 = 1.5 格；平台外缘 = 2.4 格
    assert.equal(BASE_FX_CORE_RADIUS_PX, BASE_SPEC.coreRadius * BASE_FX_PX_PER_CELL);
    assert.equal(BASE_FX_CORE_RADIUS_PX, 60);
    assert.equal(BASE_FX_CORE_RADIUS_PX, BASE_FX_SAFE_RADIUS);
    assert.equal(BASE_FX_FOOTPRINT_RADIUS_PX, BASE_SPEC.footprintRadius * BASE_FX_PX_PER_CELL);
    assert.equal(BASE_FX_FOOTPRINT_RADIUS_PX, 96);

    // 贴图元数据
    assert.equal(BASE_FX_TEXTURE_META.masterSize, 128);
    assert.deepEqual(BASE_FX_TEXTURE_META.anchor, { x: 64, y: 64 });
    assert.equal(BASE_FX_TEXTURE_META.pixels, 512);
    assert.equal(BASE_FX_TEXTURE_META.scale, 4);
    assert.equal(BASE_FX_MODEL.masterSize, 128);
    assert.equal(BASE_FX_MODEL.spriteCount, BASE_FX_SPRITES.length);
    assert.equal(BASE_FX_MODEL.explosion.frameCount, BASE_EXPLOSION_FRAME_COUNT);
  });

  it('受击爆点与炮塔殉爆：几何全部落在安全半径内，击穿暖色 > 未击穿冷色', () => {
    const pen = BASE_HIT_IMPACTS.penetrate;
    const def = BASE_HIT_IMPACTS.deflect;
    for (const m of [pen, def]) {
      // 外圈刻度弧（最大半径 ×1.06）、主环（×1.1）、锯齿爆闪（×1.08）均不得越出安全半径 60
      assert.ok(m.outerRingRadius * 1.06 + m.outerRingWidth / 2 + 1.1 <= BASE_FX_SAFE_RADIUS, `${m.kind} 外圈刻度弧越界`);
      assert.ok(m.ringRadius * 1.1 + m.ringWidth / 2 + 1.1 <= BASE_FX_SAFE_RADIUS, `${m.kind} 主环越界`);
      assert.ok(m.burstOuter * 1.08 <= BASE_FX_SAFE_RADIUS, `${m.kind} 锯齿爆闪越界`);
      assert.ok(m.ringSegments >= 4 && m.outerRingSegments >= 4);
      assert.ok(m.shards > 0 && m.sparks > 0 && m.designNote.length > 12);
    }
    // 击穿：暖色 + 阵营色反应堆外泄弧 + 更多破片 / 火花；未击穿：冷色 + 无能量弧
    assert.equal(pen.accent, '#FB923C');
    assert.equal(def.accent, '#93C5FD');
    assert.ok(pen.energyArcs > 0);
    assert.equal(def.energyArcs, 0);
    assert.ok(pen.shards > def.shards);
    assert.ok(pen.sparks > def.sparks);
    assert.ok(pen.ringSegments === 4 && pen.outerRingSegments === 8);
    assert.equal(def.ringSegments, 8, '未击穿护盾涟漪应为八段式，呼应八角基座 / 八片装甲瓣');
    assert.deepEqual([...BASE_HIT_KIND_ORDER], ['penetrate', 'deflect']);

    // 炮塔殉爆：冲击环 / 锯齿 / 火球全部落在安全半径内
    const tb = BASE_TURRET_BURST;
    assert.ok(tb.ringRadius * 1.12 + tb.ringWidth / 2 + 1.1 <= BASE_FX_SAFE_RADIUS, '炮塔殉爆冲击环越界');
    assert.ok(tb.burstOuter * 1.1 <= BASE_FX_SAFE_RADIUS, '炮塔殉爆锯齿越界');
    assert.ok(tb.fireballRadius * 1.15 <= BASE_FX_SAFE_RADIUS);
    assert.equal(tb.file, 'base-turret-burst.png');
    assert.equal(tb.life, BASE_FX_FEEDBACK.turretBurstLife);
    assert.ok(tb.shards > 0 && tb.sparks > 0 && tb.smokePuffs > 0);
  });

  it('贴图清单与烘焙产物清单自洽：4 张受击爆点（2 种类 × 2 阵营）+ 1 张炮塔殉爆', () => {
    assert.equal(BASE_FX_SPRITES.length, 5);
    const keys = BASE_FX_SPRITES.map((s) => s.key);
    const files = BASE_FX_SPRITES.map((s) => s.file);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(new Set(files).size, files.length);
    assert.deepEqual(
      keys,
      ['hit-penetrate-player', 'hit-penetrate-enemy', 'hit-deflect-player', 'hit-deflect-enemy', 'turret-burst'],
    );
    for (const sprite of BASE_FX_SPRITES) {
      if (sprite.key === 'turret-burst') {
        assert.equal(sprite.file, 'base-turret-burst.png');
        assert.equal(sprite.side, 'both');
      } else {
        assert.equal(sprite.file, `base-${sprite.key}.png`);
        assert.ok(sprite.side === 'player' || sprite.side === 'enemy');
        assert.ok(sprite.kind === 'penetrate' || sprite.kind === 'deflect');
        assert.ok(sprite.file.includes(sprite.side) && sprite.file.includes(sprite.kind));
      }
      assert.ok(sprite.label.length > 2 && sprite.nameEn.length > 2 && sprite.note.length > 12);
    }
    const fileNames = BASE_FX_FILES.map((f) => f.file);
    for (const sprite of BASE_FX_SPRITES) assert.ok(fileNames.includes(sprite.file), `产物清单缺少 ${sprite.file}`);
    for (const required of [
      'base-explosion-player-atlas.png',
      'base-explosion-enemy-atlas.png',
      'base-explosion-scorch.png',
      'base-fx-atlas.json',
      'base-fx-sheet.png',
    ]) {
      assert.ok(fileNames.includes(required), `产物清单缺少 ${required}`);
    }
  });

  it('色板与基地美术同源，阵营色与整合版一致', () => {
    const P = BASE_FX_PALETTE;
    assert.equal(P.ceramic, BASE_ART_PALETTE.ceramic);
    assert.equal(P.ceramicShade, BASE_ART_PALETTE.ceramicShade);
    assert.equal(P.mechanicalHi, BASE_ART_PALETTE.mechanicalHi);
    assert.equal(P.mechanicalLight, BASE_ART_PALETTE.mechanicalLight);
    assert.equal(P.highlight, BASE_ART_PALETTE.highlight);
    assert.equal(P.seam, BASE_ART_PALETTE.seam);
    assert.equal(BASE_FX_FACTIONS.player.accent, '#38BDF8');
    assert.equal(BASE_FX_FACTIONS.enemy.accent, '#FB7185');
    assert.equal(BASE_FX_FACTIONS.player.accent, P.player);
    assert.equal(BASE_FX_FACTIONS.enemy.accent, P.enemy);
  });

  it('受损阶段跃迁：受损 / 重创 / 濒毁三档强度逐级递增，冲击环 ≤ 4 格', () => {
    assert.deepEqual([...BASE_BREACH_ORDER], [1, 2, 3]);
    let prev = BASE_BREACH_STATES[1];
    for (const level of BASE_BREACH_ORDER) {
      const m = BASE_BREACH_STATES[level];
      assert.equal(m.level, level);
      assert.ok(m.shockRadius > 0 && m.shockRadius <= 160, '冲击环应不超过 4 格（160 母版 px）');
      assert.ok(m.flashRadius > 0 && m.flashRadius < m.shockRadius);
      assert.ok(m.chunks > 0 && m.shards > 0 && m.smokePuffs > 0 && m.embers > 0);
      assert.ok(m.life >= 0.6 && m.life <= 1.4);
      assert.ok(m.shake >= BASE_FX_FEEDBACK.shakePenetrate);
      if (level > 1) {
        assert.ok(m.shockRadius > prev.shockRadius, `${m.label} 冲击环应更大`);
        assert.ok(m.flashRadius > prev.flashRadius);
        assert.ok(m.chunks > prev.chunks);
        assert.ok(m.shards > prev.shards);
        assert.ok(m.smokePuffs > prev.smokePuffs);
        assert.ok(m.embers > prev.embers);
        assert.ok(m.arcs >= prev.arcs);
        assert.ok(m.life > prev.life);
        assert.ok(m.shake > prev.shake);
      }
      prev = m;
    }
    assert.deepEqual(
      BASE_BREACH_ORDER.map((l) => BASE_BREACH_STATES[l].key),
      ['damaged', 'crippled', 'critical'],
    );
  });

  it('环境战损规则：完好无粒子，档位越高越密集，覆盖 0–4 档', () => {
    assert.equal(BASE_AMBIENT_RULES.length, 5);
    assert.deepEqual(
      BASE_AMBIENT_RULES.map((r) => r.level),
      [0, 1, 2, 3, 4],
    );
    const l0 = baseAmbientRule(0);
    assert.equal(l0.smokePerSecond, 0);
    assert.equal(l0.emberPerSecond, 0);
    assert.equal(l0.arcPerSecond, 0);
    const l1 = baseAmbientRule(1);
    const l2 = baseAmbientRule(2);
    const l3 = baseAmbientRule(3);
    assert.ok(l1.smokePerSecond > 0 && l1.emberPerSecond > 0 && l1.arcPerSecond === 0);
    assert.ok(l2.smokePerSecond > l1.smokePerSecond && l2.emberPerSecond > l1.emberPerSecond);
    assert.ok(l2.arcPerSecond > 0);
    assert.ok(l3.smokePerSecond > l2.smokePerSecond && l3.emberPerSecond > l2.emberPerSecond);
    assert.ok(l3.arcPerSecond > l2.arcPerSecond);
    for (const r of BASE_AMBIENT_RULES) {
      assert.ok(r.smokeSize > 0 && r.emberSize > 0);
      assert.ok(r.smokePerSecond <= 5 && r.emberPerSecond <= 5 && r.arcPerSecond <= 2);
    }
    assert.equal(baseAmbientRule(-3).level, 0);
    assert.equal(baseAmbientRule(99).level, 4);
    assert.equal(baseAmbientRule(2.4).level, 2);
  });

  it('基地摧毁爆炸 8 帧：图集 / 锚点 / 时长 / 半径自洽，火球先增后减', () => {
    assert.equal(BASE_EXPLOSION_FRAME_COUNT, 8);
    assert.equal(BASE_EXPLOSION_COLS, 4);
    assert.equal(BASE_EXPLOSION_ROWS, 2);
    assert.equal(BASE_EXPLOSION_FRAME_SIZE, 512);
    assert.equal(BASE_EXPLOSION_ATLAS_WIDTH, 2048);
    assert.equal(BASE_EXPLOSION_ATLAS_HEIGHT, 1024);
    assert.equal(BASE_EXPLOSION_FRAME_DURATION, 0.13);
    assert.equal(BASE_EXPLOSION_TOTAL_DURATION, 1.04);
    assert.equal(BASE_EXPLOSION_HOLD, 0.24);
    assert.equal(BASE_EXPLOSION_LIFE, 1.28);
    assert.deepEqual([...BASE_EXPLOSION_ANCHOR], [256, 256]);
    assert.equal(BASE_EXPLOSION_MAX_RADIUS, 240);
    assert.equal(BASE_EXPLOSION_SAFE_MARGIN, 12);
    assert.ok(BASE_EXPLOSION_MAX_RADIUS + BASE_EXPLOSION_SAFE_MARGIN <= 256, '最大半径 + 安全边不得超过半帧 256');
    assert.equal(BASE_EXPLOSION_SPEC.frameCount, BASE_EXPLOSION_FRAMES.length);
    assert.equal(BASE_EXPLOSION_FRAMES.length, 8);

    const frames = BASE_EXPLOSION_FRAMES;
    frames.forEach((f, i) => {
      assert.equal(f.index, i);
      near(f.time, Number((i * 0.13).toFixed(2)), 1e-9);
      assert.ok(f.fireRadius > 0 && f.fireRadius * 1.3 <= BASE_EXPLOSION_MAX_RADIUS + 8, `第 ${i} 帧火球辉光不应越出最大半径`);
      assert.ok(f.shockRadius <= BASE_EXPLOSION_MAX_RADIUS - 4, `第 ${i} 帧冲击环应在最大半径内`);
      assert.ok(f.intensity >= 0 && f.intensity <= 1);
      assert.ok(f.smoke >= 0 && f.smoke <= 1);
      assert.ok(f.debris >= 0 && f.debris <= 1);
      assert.ok(f.flash >= 0 && f.flash <= 1);
      assert.ok(f.energyRadius === 0 || f.energyRadius <= BASE_EXPLOSION_MAX_RADIUS);
    });
    // 首帧：核心过载闪爆（flash = 1 + 阵营色能量环满强度）
    assert.equal(frames[0].flash, 1);
    assert.ok(frames[0].energyRadius > 0 && frames[0].energyAlpha > 0);
    // 火球先增后减，峰值落在第 2–3 帧；强度单调不增
    const peakIndex = frames.reduce((best, f, i) => (f.fireRadius > frames[best].fireRadius ? i : best), 0);
    assert.ok(peakIndex === 2 || peakIndex === 3, `火球峰值应在第 2–3 帧，实际 ${peakIndex}`);
    for (let i = 1; i < frames.length; i += 1) {
      assert.ok(frames[i].intensity <= frames[i - 1].intensity, '火焰强度应单调不增');
    }
    assert.ok(frames[frames.length - 1].fireRadius < frames[2].fireRadius * 0.4);
    assert.ok(frames[frames.length - 1].smoke > 0);
    // 冲击环先增后消失；能量环只在前 4 帧出现
    const shockPeak = Math.max(...frames.map((f) => f.shockRadius));
    assert.ok(shockPeak >= 220);
    assert.equal(frames[7].shockRadius, 0);
    assert.ok(frames.slice(4).every((f) => f.energyRadius === 0));
  });

  it('殉爆焦痕与受击反馈规则：数值合法且梯度合理', () => {
    assert.equal(BASE_SCORCH_SIZE, 512);
    assert.deepEqual([...BASE_SCORCH_ANCHOR], [256, 256]);
    assert.equal(BASE_SCORCH_MAX_RADIUS, 240);
    assert.equal(BASE_SCORCH_CRACK_COUNT, 11);
    assert.equal(BASE_SCORCH_HOT_CRACK_COUNT, 5);
    assert.equal(BASE_SCORCH_SHARD_COUNT, 14);
    assert.ok(BASE_SCORCH_MAX_RADIUS + 12 <= 256);
    assert.equal(BASE_SCORCH_SPEC.crackCount, BASE_SCORCH_CRACK_COUNT);
    assert.equal(BASE_SCORCH_SPEC.file, 'base-explosion-scorch.png');

    const fb = BASE_FX_FEEDBACK;
    assert.ok(fb.hitPenetrateLife > fb.hitDeflectLife && fb.hitDeflectLife > 0.1);
    assert.ok(fb.turretBurstLife > fb.hitPenetrateLife);
    assert.ok(fb.barFlashLife > 0);
    assert.ok(fb.shakeDestroyed > fb.shakePenetrate);
    assert.ok(fb.shakePenetrate > fb.shakeDeflect);
    assert.ok(fb.shakeTurretBurst > fb.shakeTurretHitDeflect);
    assert.ok(fb.shakeTurretHitPenetrate > fb.shakeTurretHitDeflect);
    assert.ok(fb.shakeLife > 0 && fb.explodeShakeLife > fb.shakeLife);
    assert.ok(fb.impactScale > 1 && fb.deflectScale < 1);
    assert.ok(fb.turretImpactScale > 0 && fb.turretImpactScale < 1);
    assert.ok(fb.ambientMaxParticles >= 32);
    assert.ok(fb.maxScorches >= 1 && fb.scorchCoolSeconds >= 2);
  });

  it('纯函数：受击判定 / 贴图 key / 阶段跃迁映射 / 爆炸帧查找 / 焦痕冷却', () => {
    // 受击判定
    assert.equal(baseHitKindFor(true, false), 'penetrate');
    assert.equal(baseHitKindFor(true, true), 'penetrate');
    assert.equal(baseHitKindFor(false, true), 'deflect');
    assert.equal(baseHitKindFor(false, false), 'deflect');
    assert.equal(baseHitSpriteKey('player', 'penetrate'), 'hit-penetrate-player');
    assert.equal(baseHitSpriteKey('enemy', 'deflect'), 'hit-deflect-enemy');
    assert.equal(baseHitImpactLife('penetrate'), BASE_FX_FEEDBACK.hitPenetrateLife);
    assert.equal(baseHitImpactLife('deflect'), BASE_FX_FEEDBACK.hitDeflectLife);
    assert.ok(baseHitImpactScale('penetrate') > baseHitImpactScale('deflect'));
    assert.ok(baseFxShakeFor('penetrate') > baseFxShakeFor('deflect'));

    // 阶段跃迁映射
    assert.equal(baseBreachLevelFor(0, 1), 1);
    assert.equal(baseBreachLevelFor(0, 2), 2);
    assert.equal(baseBreachLevelFor(0, 3), 3);
    assert.equal(baseBreachLevelFor(1, 2), 2);
    assert.equal(baseBreachLevelFor(2, 3), 3);
    assert.equal(baseBreachLevelFor(1, 1), null);
    assert.equal(baseBreachLevelFor(2, 1), null);
    assert.equal(baseBreachLevelFor(3, 3), null);
    assert.equal(baseBreachLevelFor(3, 4), null, '进入已毁由爆炸表现，不走阶段跃迁');
    assert.equal(baseBreachLevelFor(0, 4), null);
    assert.equal(baseBreachLevelFor(Number.NaN, 2), null);
    assert.equal(baseBreachLevelFor(0, 9), null);
    assert.equal(baseBreachLevelFor(-2, 2), 2);

    // 爆炸帧查找与图集矩形
    assert.equal(baseExplosionFrameAt(-1), 0);
    assert.equal(baseExplosionFrameAt(0), 0);
    assert.equal(baseExplosionFrameAt(0.129), 0);
    assert.equal(baseExplosionFrameAt(0.13), 1);
    assert.equal(baseExplosionFrameAt(0.26), 2);
    assert.equal(baseExplosionFrameAt(0.9), 6);
    assert.equal(baseExplosionFrameAt(1.04), 7);
    assert.equal(baseExplosionFrameAt(99), 7);
    assert.equal(baseExplosionFrameAt(Number.NaN), 0);
    assert.equal(baseExplosionFrameTime(0), 0);
    assert.equal(baseExplosionFrameTime(3), 0.39);
    assert.equal(baseExplosionFrameTime(7), 0.91);
    assert.equal(baseExplosionFrameTime(99), 0.91);
    assert.equal(baseExplosionFrameTime(-1), 0);
    assert.deepEqual(baseExplosionFrameRect(0), { x: 0, y: 0, w: 512, h: 512 });
    assert.deepEqual(baseExplosionFrameRect(3), { x: 1536, y: 0, w: 512, h: 512 });
    assert.deepEqual(baseExplosionFrameRect(4), { x: 0, y: 512, w: 512, h: 512 });
    assert.deepEqual(baseExplosionFrameRect(7), { x: 1536, y: 512, w: 512, h: 512 });
    assert.equal(baseExplosionFrameProgress(0), 0);
    assert.equal(baseExplosionFrameProgress(7), 1);

    // 末帧淡出
    assert.equal(baseExplosionHoldAlpha(0), 1);
    assert.equal(baseExplosionHoldAlpha(1.04), 1);
    near(baseExplosionHoldAlpha(1.04 + 0.12), 0.5, 1e-9);
    assert.equal(baseExplosionHoldAlpha(1.28), 0);
    assert.equal(baseExplosionHoldAlpha(9), 0);

    // 焦痕余温冷却
    assert.equal(baseScorchHeat(0), 1);
    near(baseScorchHeat(BASE_FX_FEEDBACK.scorchCoolSeconds), 0.35, 1e-9);
    assert.equal(baseScorchHeat(999), 0.35);
    assert.ok(baseScorchHeat(4) < baseScorchHeat(1) && baseScorchHeat(4) > 0.35);
  });

  it('模块依赖白名单：建模层 / 控制器零 DOM，贴图层不触碰游戏层', () => {
    const dir = path.join(root, 'src', 'baseFxArt');
    const modelCode = readIfExists(path.join(dir, 'baseFxArtModel.ts'));
    assert.ok(modelCode.length > 0);
    for (const dep of collectImports(modelCode)) {
      assert.ok(['../base', '../baseArt/baseArtModel'].includes(dep), `baseFxArtModel.ts 不应依赖 ${dep}`);
    }
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const controllerCode = readIfExists(path.join(dir, 'baseFxController.ts'));
    assert.ok(controllerCode.length > 0);
    for (const dep of collectImports(controllerCode)) {
      assert.ok(
        ['../base', '../baseArt/baseArtModel', './baseFxArtModel'].includes(dep),
        `baseFxController.ts 不应依赖 ${dep}`,
      );
    }
    assert.equal(/\b(document|window)\./.test(controllerCode), false, '控制器不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(controllerCode), false);

    const textureCode = readIfExists(path.join(dir, 'baseFxArtTexture.ts'));
    for (const dep of collectImports(textureCode)) {
      assert.ok(['../base', './baseFxArtModel'].includes(dep), `baseFxArtTexture.ts 不应依赖 ${dep}`);
    }

    const paintCode = readIfExists(path.join(dir, 'baseFxPaint.ts'));
    for (const dep of collectImports(paintCode)) {
      assert.ok(
        ['./baseFxArtModel', './baseFxArtTexture', './baseFxController'].includes(dep),
        `baseFxPaint.ts 不应依赖 ${dep}`,
      );
    }
    assert.equal(/from\s*['"]\.\.\/(game|chassis|unit|mapRenderer)/.test(textureCode + paintCode), false);
  });
});

describe('基地受击与爆炸美术控制器', () => {
  const baseHit = (overrides: Partial<Parameters<BaseFxController['registerBaseHit']>[0]> = {}) => ({
    side: 'player' as const,
    x: 9.4,
    y: 8.25,
    centerX: 7.4,
    centerY: 7.75,
    penetrated: true,
    blocked: false,
    damage: 600,
    hpAfter: 5400,
    maxHp: 6000,
    alive: true,
    ...overrides,
  });

  it('基地受击：击穿 / 未击穿爆点、旋转朝向、缩放、闪白与震动', () => {
    const fx = new BaseFxController({ seed: 123 });
    const pen = fx.registerBaseHit(baseHit());
    assert.equal(pen.kind, 'penetrate');
    assert.equal(pen.level, 0);
    assert.equal(pen.previousLevel, 0);
    assert.equal(pen.breach, null);
    assert.equal(fx.hitCount, 1);
    const snap = fx.snapshot();
    assert.equal(snap.hits.length, 1);
    const h = snap.hits[0];
    assert.equal(h.kind, 'penetrate');
    assert.equal(h.side, 'player');
    assert.equal(h.life, BASE_FX_FEEDBACK.hitPenetrateLife);
    near(h.scale, baseHitImpactScale('penetrate'), 1e-9);
    near(h.rotation, Math.atan2(7.75 - 8.25, 7.4 - 9.4), 1e-9);
    assert.equal(fx.barFlash('player'), 1);
    assert.equal(fx.barFlash('enemy'), 0);
    const off = fx.shakeOffset();
    assert.ok(Math.hypot(off.x, off.y) > 0.5, '击穿受击应产生镜头震动');
    assert.equal(fx.active, true);

    const def = fx.registerBaseHit(baseHit({ penetrated: false, blocked: true, damage: 0, hpAfter: 5400 }));
    assert.equal(def.kind, 'deflect');
    assert.equal(fx.hitCount, 2);
    const h2 = fx.snapshot().hits[1];
    assert.equal(h2.life, BASE_FX_FEEDBACK.hitDeflectLife);
    near(h2.scale, baseHitImpactScale('deflect') * 0.84, 1e-9, '0 伤害受击爆点应略小');
    assert.ok(baseHitImpactScale('penetrate') > baseHitImpactScale('deflect'));
  });

  it('阶段跃迁：跨过 70% / 40% / 15% 阈值各触发一次，同档不重复，进入已毁不走跃迁', () => {
    const fx = new BaseFxController({ seed: 7 });
    const r1 = fx.registerBaseHit(baseHit({ hpAfter: 4050 }));
    assert.equal(r1.level, 1);
    assert.equal(r1.previousLevel, 0);
    assert.equal(r1.breach, 1);
    assert.equal(fx.breachCount, 1);
    assert.equal(fx.levelOf('player'), 1);
    const b1 = fx.snapshot().breaches[0];
    assert.equal(b1.level, 1);
    assert.equal(b1.life, BASE_BREACH_STATES[1].life);
    assert.equal(b1.x, 7.4);
    assert.equal(b1.y, 7.75);

    // 同档受击：不重复触发
    const same = fx.registerBaseHit(baseHit({ hpAfter: 3600 }));
    assert.equal(same.level, 1);
    assert.equal(same.breach, null);
    assert.equal(fx.breachCount, 1);

    const r2 = fx.registerBaseHit(baseHit({ hpAfter: 2250 }));
    assert.equal(r2.breach, 2);
    const r3 = fx.registerBaseHit(baseHit({ hpAfter: 750 }));
    assert.equal(r3.breach, 3);
    assert.equal(fx.breachCount, 3);
    assert.deepEqual(
      fx.snapshot().breaches.map((b) => b.level),
      [1, 2, 3],
    );

    // 跨档跳级（1 → 3 直接落到 3）
    const fx2 = new BaseFxController({ seed: 8 });
    fx2.registerBaseHit(baseHit({ hpAfter: 4050 }));
    const jump = fx2.registerBaseHit(baseHit({ hpAfter: 600 }));
    assert.equal(jump.previousLevel, 1);
    assert.equal(jump.level, 3);
    assert.equal(jump.breach, 3);

    // 直接进入已毁：不产生阶段跃迁（由爆炸负责）
    const fx3 = new BaseFxController({ seed: 9 });
    const dead = fx3.registerBaseHit(baseHit({ hpAfter: 0, alive: false }));
    assert.equal(dead.level, 4);
    assert.equal(dead.breach, null);
    assert.equal(fx3.breachCount, 0);
  });

  it('炮塔受击与炮塔被毁：缩小版爆点 + 殉爆记录', () => {
    const fx = new BaseFxController({ seed: 11 });
    fx.registerTurretHit({
      side: 'enemy',
      turretIndex: 0,
      x: 21,
      y: 7.75,
      penetrated: true,
      blocked: false,
      damage: 340,
      destroyedNow: false,
      centerX: 22.1,
      centerY: 7.75,
    });
    assert.equal(fx.hitCount, 1);
    assert.equal(fx.turretBurstCount, 0);
    const hit = fx.snapshot().hits[0];
    near(hit.life, BASE_FX_FEEDBACK.hitPenetrateLife * 0.88, 1e-9);
    near(hit.scale, BASE_FX_FEEDBACK.turretImpactScale, 1e-9);
    near(hit.rotation, Math.atan2(0, 22.1 - 21), 1e-9);
    assert.equal(fx.barFlash('enemy'), 1);

    fx.registerTurretHit({
      side: 'enemy',
      turretIndex: 0,
      x: 21,
      y: 7.75,
      penetrated: true,
      blocked: false,
      damage: 500,
      destroyedNow: true,
      centerX: 22.1,
      centerY: 7.75,
    });
    assert.equal(fx.turretBurstCount, 1);
    const burst = fx.snapshot().turretBursts[0];
    assert.equal(burst.life, BASE_TURRET_BURST.life);
    assert.ok(burst.rotation >= 0 && burst.rotation < Math.PI * 2);
    assert.equal(burst.side, 'enemy');
  });

  it('基地被毁：8 帧爆炸记录 + 永久焦痕 + 强震动；焦痕冷却到 0.35 并受上限约束', () => {
    const fx = new BaseFxController({ seed: 21, maxScorches: 2 });
    fx.registerBaseDestroyed({ side: 'enemy', x: 22.1, y: 7.75 });
    assert.equal(fx.explosionCount, 1);
    assert.equal(fx.scorchCount, 1);
    assert.equal(fx.levelOf('enemy'), 4);
    const snap = fx.snapshot();
    assert.equal(snap.explosions[0].life, BASE_EXPLOSION_LIFE);
    assert.equal(snap.scorches[0].heat, 1);
    assert.equal(snap.scorches[0].x, 22.1);
    assert.ok(Math.hypot(fx.shakeOffset().x, fx.shakeOffset().y) > BASE_FX_FEEDBACK.shakeDeflect);

    // 爆炸持续 1.28s 后移除；焦痕永久保留
    fx.update(1.0);
    assert.equal(fx.explosionCount, 1);
    fx.update(0.3);
    assert.equal(fx.explosionCount, 0);
    assert.equal(fx.scorchCount, 1);
    fx.update(1.0);
    near(fx.snapshot().scorches[0].heat, baseScorchHeat(2.3), 1e-9);
    fx.update(6.0);
    near(fx.snapshot().scorches[0].heat, 0.35, 1e-6, '焦痕余温应冷却到 0.35');
    assert.equal(fx.scorchCount, 1);

    // 焦痕数量上限
    fx.registerBaseDestroyed({ side: 'player', x: 7.4, y: 7.75 });
    fx.registerBaseDestroyed({ side: 'enemy', x: 22.1, y: 7.75 });
    assert.equal(fx.scorchCount, 2);
  });

  it('update：爆点 / 跃迁 / 殉爆按寿命过期，闪白与震动衰减归零', () => {
    const fx = new BaseFxController({ seed: 31 });
    fx.registerBaseHit(baseHit({ hpAfter: 4050 }));
    assert.equal(fx.hitCount, 1);
    assert.equal(fx.breachCount, 1);

    fx.update(0.1);
    near(fx.snapshot().hits[0].age, 0.1, 1e-9);
    assert.ok(fx.barFlash('player') > 0 && fx.barFlash('player') < 1);

    // 受击爆点 0.34s 过期（0.1 + 0.3 = 0.4 > 0.34）
    fx.update(0.3);
    assert.equal(fx.hitCount, 0);
    assert.equal(fx.breachCount, 1, '阶段跃迁 0.8s 仍在播放');

    // 0.1 + 0.3 + 0.6 = 1.0 > 0.8：阶段跃迁过期；震动 0.42s、闪白 0.5s 均已归零
    fx.update(0.6);
    assert.equal(fx.breachCount, 0);
    assert.equal(fx.barFlash('player'), 0);
    const off = fx.shakeOffset();
    assert.deepEqual(off, { x: 0, y: 0 });
    assert.equal(fx.active, false);

    // 炮塔殉爆 0.62s 过期
    fx.registerTurretHit({
      side: 'enemy',
      turretIndex: 1,
      x: 21,
      y: 8.5,
      penetrated: true,
      blocked: false,
      damage: 500,
      destroyedNow: true,
    });
    assert.equal(fx.turretBurstCount, 1);
    fx.update(0.7);
    assert.equal(fx.turretBurstCount, 0);
  });

  it('环境战损：按档位持续生成烟团 / 余烬 / 电弧，完好不生成，粒子数受上限约束', () => {
    const run = (fx: BaseFxController, source: BaseAmbientSource, seconds: number, seen?: Set<string>) => {
      const steps = Math.round(seconds * 60);
      for (let i = 0; i < steps; i += 1) {
        fx.update(1 / 60, [source]);
        if (seen) for (const p of fx.snapshot().ambient) seen.add(p.kind);
      }
    };

    // 完好（0 档）：不生成任何环境粒子
    const fx0 = new BaseFxController({ seed: 41 });
    run(fx0, { side: 'enemy', x: 22.1, y: 7.75, level: 0, alive: true }, 3);
    assert.equal(fx0.ambientCount, 0);

    // 重创（2 档）：烟团 + 余烬
    const fx2 = new BaseFxController({ seed: 41 });
    const kinds2 = new Set<string>();
    run(fx2, { side: 'enemy', x: 22.1, y: 7.75, level: 2, alive: true }, 2, kinds2);
    assert.ok(kinds2.has('smoke'), '重创档应持续冒烟');
    assert.ok(kinds2.has('ember'), '重创档应持续有余烬');
    assert.ok(fx2.ambientCount > 4);
    assert.ok(fx2.snapshot().ambient.every((p) => p.side === 'enemy' && p.life > 0 && p.age >= 0));

    // 濒毁（3 档）：粒子更多且出现阵营色电弧（电弧寿命极短，需在推进过程中采样）
    const fx3 = new BaseFxController({ seed: 41 });
    const kinds3 = new Set<string>();
    run(fx3, { side: 'player', x: 7.4, y: 7.75, level: 3, alive: true }, 2, kinds3);
    assert.ok(kinds3.has('arc'), '濒毁档应出现反应堆电弧');
    assert.ok(fx3.ambientCount > fx2.ambientCount, '濒毁档环境粒子应比重创档更密集');
    const arcSeen: { size: number } = { size: 0 };
    const fxArc = new BaseFxController({ seed: 43 });
    for (let i = 0; i < 150; i += 1) {
      fxArc.update(1 / 60, [{ side: 'player', x: 7.4, y: 7.75, level: 3, alive: true }]);
      const arc = fxArc.snapshot().ambient.find((p) => p.kind === 'arc');
      if (arc) {
        arcSeen.size = arc.size;
        break;
      }
    }
    assert.ok(arcSeen.size >= 40 && arcSeen.size <= 62, '电弧外端半径应在 40–62 母版 px');

    // 粒子上限
    const fxCap = new BaseFxController({ seed: 42, ambientMaxParticles: 8 });
    run(fxCap, { side: 'enemy', x: 22.1, y: 7.75, level: 3, alive: true }, 4);
    assert.ok(fxCap.ambientCount <= 8, `环境粒子应受上限 8 约束，实际 ${fxCap.ambientCount}`);

    // 档位降为 0 后不再新增，旧粒子自然消散
    run(fx2, { side: 'enemy', x: 22.1, y: 7.75, level: 0, alive: true }, 4);
    assert.equal(fx2.ambientCount, 0);
  });

  it('reset：清空全部记录、档位、闪白、震动与随机序列；快照为独立副本', () => {
    const fx = new BaseFxController({ seed: 51 });
    fx.registerBaseHit(baseHit({ hpAfter: 4050 }));
    fx.registerBaseDestroyed({ side: 'enemy', x: 22.1, y: 7.75 });
    fx.update(0.2, [{ side: 'enemy', x: 22.1, y: 7.75, level: 4, alive: false }]);
    assert.ok(fx.active);

    const snapA = fx.snapshot();
    const snapB = fx.snapshot();
    assert.notEqual(snapA.hits, snapB.hits, '快照数组应为独立副本');
    (snapA.hits as unknown as unknown[]).push({});
    assert.equal(fx.hitCount, 1, '修改快照不应影响控制器内部状态');

    fx.reset();
    assert.equal(fx.hitCount, 0);
    assert.equal(fx.breachCount, 0);
    assert.equal(fx.turretBurstCount, 0);
    assert.equal(fx.explosionCount, 0);
    assert.equal(fx.scorchCount, 0);
    assert.equal(fx.ambientCount, 0);
    assert.equal(fx.barFlash('player'), 0);
    assert.equal(fx.barFlash('enemy'), 0);
    assert.deepEqual(fx.shakeOffset(), { x: 0, y: 0 });
    assert.equal(fx.levelOf('player'), 0);
    assert.equal(fx.levelOf('enemy'), 0);
    assert.equal(fx.active, false);

    // reset 后同一事件序列结果可复现（随机序列重置）
    fx.registerBaseDestroyed({ side: 'enemy', x: 22.1, y: 7.75 });
    const rotAfterReset = fx.snapshot().scorches[0].rotation;
    fx.reset();
    fx.registerBaseDestroyed({ side: 'enemy', x: 22.1, y: 7.75 });
    near(fx.snapshot().scorches[0].rotation, rotAfterReset, 1e-12);
  });
});

describe('基地受击与爆炸美术烘焙产物', () => {
  it('base-fx-atlas.json 与 PNG 贴图 / 图集 / 焦痕 / 总览图一致且自检通过', () => {
    const dir = path.join(root, 'public', 'assets', 'base-fx');
    const jsonPath = path.join(dir, 'base-fx-atlas.json');
    assert.ok(fs.existsSync(jsonPath), '缺少 base-fx-atlas.json，请先运行 npm run bake:base-fx');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    const meta = json.meta;

    assert.equal(meta.format, 'RGBA');
    assert.equal(meta.masterSize, 128);
    assert.deepEqual(meta.anchorMaster, { x: 64, y: 64 });
    assert.deepEqual(meta.anchor, { x: 256, y: 256 });
    assert.equal(meta.textureSize, 512);
    assert.equal(meta.textureScale, 4);
    assert.equal(meta.safeRadius, 60);
    assert.equal(meta.pxPerCell, 40);
    assert.deepEqual(meta.palette, BASE_FX_PALETTE);
    assert.equal(meta.factions.player.accent, '#38BDF8');
    assert.equal(meta.factions.enemy.accent, '#FB7185');
    assert.deepEqual(meta.feedback, BASE_FX_FEEDBACK);
    assert.equal(meta.hitImpacts.penetrate.accent, '#FB923C');
    assert.equal(meta.hitImpacts.deflect.accent, '#93C5FD');

    // 爆炸元数据
    const ex = meta.explosion;
    assert.equal(ex.frameCount, 8);
    assert.equal(ex.cols, 4);
    assert.equal(ex.rows, 2);
    assert.equal(ex.frameSize, 512);
    assert.equal(ex.atlasWidth, 2048);
    assert.equal(ex.atlasHeight, 1024);
    assert.equal(ex.frameDuration, 0.13);
    assert.equal(ex.totalDuration, 1.04);
    assert.equal(ex.hold, 0.24);
    assert.equal(ex.maxRadius, 240);
    assert.deepEqual(ex.anchor, { x: 256, y: 256 });
    assert.equal(ex.frames.length, 8);
    assert.equal(json.explosion.playerAtlas, 'base-explosion-player-atlas.png');
    assert.equal(json.explosion.enemyAtlas, 'base-explosion-enemy-atlas.png');
    assert.equal(json.explosion.frames.length, 8);
    json.explosion.frames.forEach((f: { index: number; rect: { x: number; y: number; w: number; h: number } }, i: number) => {
      assert.equal(f.index, i);
      assert.deepEqual(f.rect, baseExplosionFrameRect(i));
    });
    ex.frames.forEach((f: { index: number; time: number }, i: number) => {
      assert.equal(f.index, i);
      near(f.time, Number((i * 0.13).toFixed(2)), 1e-9);
    });

    // 焦痕元数据
    assert.equal(meta.scorch.size, 512);
    assert.equal(meta.scorch.maxRadius, 240);
    assert.equal(meta.scorch.crackCount, 11);
    assert.equal(meta.scorch.hotCrackCount, 5);
    assert.equal(meta.scorch.shardCount, 14);
    assert.equal(json.scorch.file, 'base-explosion-scorch.png');

    // 受击 / 炮塔爆点 PNG（512 × 512 RGBA）
    assert.equal(Object.keys(json.sprites).length, BASE_FX_SPRITES.length);
    for (const sprite of BASE_FX_SPRITES) {
      const entry = json.sprites[sprite.key];
      assert.ok(entry, `图集 JSON 缺少 ${sprite.key}`);
      assert.equal(entry.file, sprite.file);
      const file = path.join(dir, sprite.file);
      assert.ok(fs.existsSync(file), `缺少 ${sprite.file}`);
      const header = readPngHeader(file);
      assert.equal(header.width, 512);
      assert.equal(header.height, 512);
      assert.equal(header.colorType, 6, `${sprite.file} 应为 RGBA`);
      assert.deepEqual(entry.anchor, { x: 256, y: 256 });
      const check = meta.checks.sprites.find((c: { key: string }) => c.key === sprite.key);
      assert.ok(check, `自检缺少 ${sprite.key}`);
      assert.equal(check.cornersTransparent, true);
      assert.equal(check.withinSafeRadius, true);
      assert.ok(check.opaquePx > 9000);
    }

    // 爆炸图集（2048 × 1024 RGBA）与 16 帧自检
    for (const atlasName of ['base-explosion-player-atlas.png', 'base-explosion-enemy-atlas.png']) {
      const header = readPngHeader(path.join(dir, atlasName));
      assert.equal(header.width, 2048);
      assert.equal(header.height, 1024);
      assert.equal(header.colorType, 6);
    }
    assert.equal(meta.checks.explosion.length, 16);
    for (const c of meta.checks.explosion) {
      assert.equal(c.cornersTransparent, true, `${c.side} 第 ${c.index} 帧四角应透明`);
      assert.equal(c.withinMaxRadius, true, `${c.side} 第 ${c.index} 帧应落在最大半径 240 内`);
      assert.ok(c.opaquePx > 1800);
    }

    // 焦痕 PNG
    const scorchHeader = readPngHeader(path.join(dir, 'base-explosion-scorch.png'));
    assert.equal(scorchHeader.width, 512);
    assert.equal(scorchHeader.height, 512);
    assert.equal(scorchHeader.colorType, 6);
    assert.equal(meta.checks.scorch.cornersTransparent, true);
    assert.equal(meta.checks.scorch.withinMaxRadius, true);
    assert.ok(meta.checks.scorch.opaquePx > 30000);

    // 差异校验（双方爆点 / 击穿 vs 未击穿 / 双方爆炸 / 首末帧）
    assert.ok(meta.checks.diff.hitPenetratePlayerVsEnemy >= 200);
    assert.ok(meta.checks.diff.hitDeflectPlayerVsEnemy >= 200);
    assert.ok(meta.checks.diff.hitPenetrateVsDeflect >= 3000);
    assert.ok(meta.checks.diff.explosionPlayerVsEnemy >= 800);
    assert.ok(meta.checks.diff.explosionFrame0VsFrame7 >= 5000);
    assert.ok(meta.checks.diff.explosionFrame2VsFrame5 >= 8000);

    // 总览图
    const sheetHeader = readPngHeader(path.join(dir, 'base-fx-sheet.png'));
    assert.equal(sheetHeader.width, 1920);
    assert.equal(sheetHeader.height, 1160);
    assert.equal(sheetHeader.colorType, 6);
  });
});
