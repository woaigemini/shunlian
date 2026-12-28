/**
 * 终局美术建模与贴图自动化测试（游戏胜利套件 + 基地摧毁爆炸 + 殉爆焦痕）
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 胜利套件：光辉 1024² / 徽记 512² / 绶带 1024×320，锚点、几何嵌套与安全边自洽；
 * 2. 基地摧毁爆炸：8 帧 4×2 图集 2048×1024、单帧 512、帧间隔 0.13s、总时长 1.04s，
 *    时间→帧序号 / 帧矩形 / 归一化进度映射精确，帧参数随爆炸阶段推进；
 * 3. 殉爆焦痕：512×512、锚点居中、裂纹 / 残片数量与最大半径不超过安全边；
 * 4. 色板：共用材质色与底盘 / 武器 / 基地完全一致，胜利金 / 天蓝 / 翠绿 / 爆燃橙语义清晰；
 * 5. 模块边界：建模层零 DOM 零 import；贴图层只引用 ./finaleArtModel，不触碰游戏 / 渲染 / 音频；
 * 6. 烘焙产物：11 张 PNG + finale-atlas.json 与源码规格、图集帧、像素自检数据一致；
 * 7. 接入：finale-preview.html、vite 构建入口、bake:finale 脚本与预览页就绪标记存在。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BASE_EXPLOSION_ART,
  BASE_SCORCH_ART,
  DRAW_ART_BANNER,
  DRAW_ART_EMBLEM,
  DRAW_ART_RAYS,
  EXPLOSION_FRAME_COUNT,
  FINALE_ART_FILES,
  FINALE_ART_PALETTE,
  FINALE_ATLASES,
  VICTORY_ART_BANNER,
  VICTORY_ART_EMBLEM,
  VICTORY_ART_RAYS,
  explosionFrameAt,
  explosionFrameProgress,
  explosionFrameRect,
  explosionFrameTime,
} from '../src/finaleArt/finaleArtModel';
import { CHASSIS_PALETTE } from '../src/chassis/chassisTexture';
import { WEAPON_PALETTE } from '../src/weapons/weaponTexture';
import { BASE_ART_PALETTE } from '../src/baseArt/baseArtTexture';

import { near, readPngHeader } from './helpers/common';

const root = process.cwd();
const finaleDir = path.join(root, 'public', 'assets', 'finale');

describe('终局美术建模与贴图（胜利套件 + 基地摧毁爆炸）', () => {
  it('色板：共用材质色与底盘 / 武器 / 基地一致，终局语义色齐全且区分明确', () => {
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
      assert.equal(FINALE_ART_PALETTE[key], CHASSIS_PALETTE[key], `${key} 应与底盘色板一致`);
      assert.equal(FINALE_ART_PALETTE[key], WEAPON_PALETTE[key], `${key} 应与武器色板一致`);
      assert.equal(FINALE_ART_PALETTE[key], BASE_ART_PALETTE[key], `${key} 应与基地色板一致`);
    }
    for (const key of [
      'gold',
      'goldLight',
      'goldHot',
      'goldShade',
      'goldDeep',
      'cyan',
      'cyanLight',
      'emerald',
      'emeraldLight',
      'amber',
      'amberLight',
      'amberHot',
      'amberShade',
      'amberDeep',
      'slate',
      'slateLight',
      'slateDark',
      'fireWhite',
      'fireCore',
      'fireHot',
      'fire',
      'fireDeep',
      'smoke',
      'smokeLight',
      'scorch',
      'char',
    ] as const) {
      assert.match(FINALE_ART_PALETTE[key], /^#[0-9A-F]{6}$/, `${key} 应为 6 位十六进制色`);
    }
    // 我方天蓝 / 敌方玫红与基地美术同口径
    assert.equal(FINALE_ART_PALETTE.player, '#38BDF8');
    assert.equal(FINALE_ART_PALETTE.cyan, '#38BDF8');
    assert.equal(FINALE_ART_PALETTE.enemy, '#FB7185');
    // 胜利金、爆燃橙、翠绿、烟尘两两不同
    const unique = new Set([
      FINALE_ART_PALETTE.gold,
      FINALE_ART_PALETTE.fire,
      FINALE_ART_PALETTE.emerald,
      FINALE_ART_PALETTE.smoke,
    ]);
    assert.equal(unique.size, 4);
    // 爆炸亮度阶梯：白热 > 火芯 > 爆燃 > 深焰
    const luma = (hex: string): number => {
      const n = Number.parseInt(hex.slice(1), 16);
      return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
    };
    assert.ok(luma(FINALE_ART_PALETTE.fireWhite) > luma(FINALE_ART_PALETTE.fireCore));
    assert.ok(luma(FINALE_ART_PALETTE.fireCore) > luma(FINALE_ART_PALETTE.fire));
    assert.ok(luma(FINALE_ART_PALETTE.fire) > luma(FINALE_ART_PALETTE.fireDeep));
  });

  it('胜利套件：光辉 1024² / 徽记 512² / 绶带 1024×320，锚点与几何层层嵌套且不越界', () => {
    // 光辉
    const rays = VICTORY_ART_RAYS;
    assert.equal(rays.file, 'victory-rays.png');
    assert.equal(rays.masterSize, 512);
    assert.equal(rays.textureSize, 1024);
    assert.equal(rays.scale, 2);
    assert.deepEqual(rays.anchor, { x: 512, y: 512 });
    assert.deepEqual(rays.anchorMaster, { x: 256, y: 256 });
    assert.equal(rays.primaryRayCount, 12);
    assert.equal(rays.secondaryRayCount, 12);
    assert.ok(rays.primaryRayOuter <= 500, '主射线应留 ≥ 12px 安全边');
    assert.ok(rays.secondaryRayOuter < rays.primaryRayOuter);
    assert.ok(rays.rayInner < rays.secondaryRayOuter);
    assert.equal(rays.ringRadii.length, 3);
    assert.ok(rays.ringRadii[0] < rays.ringRadii[1] && rays.ringRadii[1] < rays.ringRadii[2]);
    assert.ok(rays.ringRadii[2] < rays.primaryRayOuter);

    // 徽记
    const em = VICTORY_ART_EMBLEM;
    assert.equal(em.file, 'victory-emblem.png');
    assert.equal(em.masterSize, 256);
    assert.equal(em.textureSize, 512);
    assert.equal(em.scale, 2);
    assert.deepEqual(em.anchor, { x: 256, y: 256 });
    assert.deepEqual(em.anchorMaster, { x: 128, y: 128 });
    assert.ok(em.outerRadius > em.bandOuter, '外框应包住金环');
    assert.ok(em.bandOuter > em.bandInner, '金环应有宽度');
    assert.ok(em.bandInner > em.fieldRadius, '金环内沿应大于深色内场');
    assert.ok(em.fieldRadius > em.wreathRadius, '月桂轨道应落在内场里');
    assert.ok(em.wreathRadius > em.innerDiscRadius, '月桂应环抱中央圆盘');
    assert.equal(em.leafCountPerSide, 11);
    assert.equal(em.leafCountPerSide * 2, 22);
    assert.ok(em.innerDiscRadius > 0);
    assert.ok(Math.hypot(em.chevronHalfWidth, em.chevronHalfHeight) < em.innerDiscRadius, 'V 字徽记应完整落在中央圆盘内');
    assert.ok(em.outerRadius + 8 <= em.masterSize, '八角外框 + 描边应落在 256 母版内');
    assert.ok(em.chevronHalfWidth * 2 > 120 && em.chevronHalfHeight * 2 > 120, 'V 字徽记应足够醒目');

    // 绶带
    const bn = VICTORY_ART_BANNER;
    assert.equal(bn.file, 'victory-banner.png');
    assert.equal(bn.masterWidth, 512);
    assert.equal(bn.masterHeight, 160);
    assert.equal(bn.textureWidth, 1024);
    assert.equal(bn.textureHeight, 320);
    assert.equal(bn.scale, 2);
    assert.deepEqual(bn.anchor, { x: 512, y: 160 });
    assert.deepEqual(bn.anchorMaster, { x: 256, y: 80 });
    assert.equal(bn.plateHalfWidth, 350);
    assert.equal(bn.plateHalfHeight, 108);
    assert.equal(bn.plateCut, 26);
    assert.ok(bn.tailReach > bn.plateHalfWidth, '燕尾应伸出主面板两侧');
    assert.ok(bn.tailReach < bn.masterWidth, '燕尾应落在 512 母版内');
    assert.ok(bn.tailReach - bn.tailNotch > bn.plateHalfWidth, '燕尾缺口不应切进主面板');
    assert.ok(bn.tailHalfHeight < bn.plateHalfHeight);
    assert.ok(bn.plateHalfHeight < bn.textureHeight / 2, '主面板应完整落在 320 高贴图内');
    assert.equal(bn.title, 'VICTORY');
    assert.ok(bn.subtitle.includes('战斗胜利'));
    assert.ok(bn.micro.includes('BATTLE RESOLVED'));

    // 三层尺寸关系：光辉画幅不小于绶带、徽记最小并压住绶带上沿
    assert.ok(rays.textureSize >= bn.textureWidth && bn.textureWidth > em.textureSize);
  });

  it('平局套件：琥珀光辉 / 平局徽记 / DRAW 绶带与胜利套件同构，仅文件与文案区分', () => {
    assert.equal(DRAW_ART_RAYS.file, 'draw-rays.png');
    assert.equal(DRAW_ART_RAYS.textureSize, VICTORY_ART_RAYS.textureSize);
    assert.deepEqual(DRAW_ART_RAYS.anchor, VICTORY_ART_RAYS.anchor);
    assert.equal(DRAW_ART_RAYS.primaryRayCount, VICTORY_ART_RAYS.primaryRayCount);
    assert.equal(DRAW_ART_RAYS.secondaryRayCount, VICTORY_ART_RAYS.secondaryRayCount);

    assert.equal(DRAW_ART_EMBLEM.file, 'draw-emblem.png');
    assert.equal(DRAW_ART_EMBLEM.textureSize, VICTORY_ART_EMBLEM.textureSize);
    assert.equal(DRAW_ART_EMBLEM.outerRadius, VICTORY_ART_EMBLEM.outerRadius);
    assert.equal(DRAW_ART_EMBLEM.leafCountPerSide, VICTORY_ART_EMBLEM.leafCountPerSide);

    const bn = DRAW_ART_BANNER;
    assert.equal(bn.file, 'draw-banner.png');
    assert.equal(bn.textureWidth, VICTORY_ART_BANNER.textureWidth);
    assert.equal(bn.textureHeight, VICTORY_ART_BANNER.textureHeight);
    assert.equal(bn.title, 'DRAW');
    assert.ok(bn.subtitle.includes('平局'));
    assert.ok(bn.micro.includes('BATTLE DRAWN'));
    assert.notEqual(DRAW_ART_RAYS.file, VICTORY_ART_RAYS.file);
    assert.notEqual(DRAW_ART_EMBLEM.file, VICTORY_ART_EMBLEM.file);
    assert.notEqual(DRAW_ART_BANNER.file, VICTORY_ART_BANNER.file);
  });

  it('基地摧毁爆炸：8 帧 4×2 图集、时间轴 / 帧矩形 / 进度映射精确，帧参数随阶段推进', () => {
    const exp = BASE_EXPLOSION_ART;
    assert.equal(exp.file, 'base-destroyed-explosion.png');
    assert.equal(exp.cols, 4);
    assert.equal(exp.rows, 2);
    assert.equal(exp.frameCount, 8);
    assert.equal(EXPLOSION_FRAME_COUNT, 8);
    assert.equal(exp.frameSize, 512);
    assert.equal(exp.masterSize, 256);
    assert.equal(exp.scale, 2);
    assert.equal(exp.atlasWidth, 2048);
    assert.equal(exp.atlasHeight, 1024);
    assert.equal(exp.cols * exp.frameSize, exp.atlasWidth);
    assert.equal(exp.rows * exp.frameSize, exp.atlasHeight);
    assert.deepEqual(exp.anchor, { x: 256, y: 256 });
    assert.deepEqual(exp.anchorMaster, { x: 128, y: 128 });
    assert.equal(exp.frameDuration, 0.13);
    near(exp.totalDuration, exp.frameDuration * exp.frameCount, 1e-12);
    assert.equal(exp.totalDuration, 1.04);
    assert.equal(exp.maxRadius, 242);
    assert.equal(exp.safeMargin, 12);
    assert.ok(exp.maxRadius + exp.safeMargin <= exp.frameSize / 2, '最大波及半径 + 安全边应落在 512 帧内');
    assert.equal(exp.frames.length, exp.frameCount);

    // 帧序号与起始时间
    assert.deepEqual(
      exp.frames.map((f) => f.index),
      [0, 1, 2, 3, 4, 5, 6, 7],
    );
    assert.deepEqual(
      exp.frames.map((f) => f.time),
      [0, 0.13, 0.26, 0.39, 0.52, 0.65, 0.78, 0.91],
    );
    for (const f of exp.frames) {
      assert.equal(f.time, explosionFrameTime(f.index));
      assert.ok(f.key.length > 2 && f.label.length >= 4);
      assert.ok(f.fireRadius > 0 && f.fireRadius <= exp.maxRadius);
      assert.ok(f.shockRadius >= 0 && f.shockRadius <= exp.maxRadius);
      assert.ok(f.intensity >= 0 && f.intensity <= 1);
      assert.ok(f.shockAlpha >= 0 && f.shockAlpha <= 1);
      assert.ok(f.smoke >= 0 && f.smoke <= 1);
      assert.ok(f.debris >= 0 && f.debris <= 1);
      assert.ok(f.flash >= 0 && f.flash <= 1);
    }

    // 阶段推进：闪光衰减、火球先增后减、冲击环扩张后归零、烟尘先增后散
    assert.equal(exp.frames[0].flash, 1);
    for (let i = 1; i < exp.frameCount; i += 1) {
      assert.ok(exp.frames[i].flash <= exp.frames[i - 1].flash, `flash 应逐帧不增（帧 ${i}）`);
    }
    assert.equal(exp.frames[4].flash, 0);
    assert.equal(exp.frames[7].flash, 0);
    const peakFire = Math.max(...exp.frames.map((f) => f.fireRadius));
    assert.equal(peakFire, exp.frames[3].fireRadius);
    assert.ok(exp.frames[3].fireRadius > exp.frames[2].fireRadius, '峰值火球应大于绽放帧');
    assert.ok(exp.frames[7].fireRadius < exp.frames[6].fireRadius, '末帧火球应继续衰减');
    const peakShock = Math.max(...exp.frames.map((f) => f.shockRadius));
    assert.ok(peakShock <= exp.maxRadius);
    assert.equal(peakShock, exp.frames[5].shockRadius);
    for (let i = 1; i <= 5; i += 1) {
      assert.ok(exp.frames[i].shockRadius >= exp.frames[i - 1].shockRadius, `冲击环半径应单调扩张（帧 ${i}）`);
    }
    assert.equal(exp.frames[6].shockRadius, 0);
    assert.equal(exp.frames[7].shockRadius, 0);
    assert.ok(exp.frames[5].smoke > exp.frames[3].smoke);
    assert.ok(exp.frames[7].smoke < exp.frames[5].smoke, '末帧烟尘应开始消散');
    assert.ok(exp.frames[7].debris < exp.frames[3].debris, '末帧碎片应少于爆发帧');

    // 时间 → 帧序号
    assert.equal(explosionFrameAt(-1), 0);
    assert.equal(explosionFrameAt(0), 0);
    assert.equal(explosionFrameAt(0.129), 0);
    assert.equal(explosionFrameAt(0.13), 1);
    assert.equal(explosionFrameAt(0.26), 2);
    assert.equal(explosionFrameAt(0.39), 3);
    assert.equal(explosionFrameAt(0.52), 4);
    assert.equal(explosionFrameAt(0.65), 5);
    assert.equal(explosionFrameAt(0.78), 6);
    assert.equal(explosionFrameAt(0.91), 7);
    assert.equal(explosionFrameAt(1.039), 7);
    assert.equal(explosionFrameAt(1.04), 7, '越过总时长后应夹紧到末帧');
    assert.equal(explosionFrameAt(99), 7);
    assert.equal(explosionFrameAt(Number.NaN), 0);

    // 帧序号 → 起始时间（越界夹紧）
    assert.equal(explosionFrameTime(-3), 0);
    assert.equal(explosionFrameTime(3), 0.39);
    assert.equal(explosionFrameTime(7), 0.91);
    assert.equal(explosionFrameTime(99), 0.91);
    assert.equal(explosionFrameTime(Number.NaN), 0);

    // 图集帧矩形：行优先 4×2，互不重叠且全部落在 2048×1024 内
    const seen = new Set<string>();
    for (let i = 0; i < exp.frameCount; i += 1) {
      const r = explosionFrameRect(i);
      assert.equal(r.w, exp.frameSize);
      assert.equal(r.h, exp.frameSize);
      assert.equal(r.x, (i % exp.cols) * exp.frameSize);
      assert.equal(r.y, Math.floor(i / exp.cols) * exp.frameSize);
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= exp.atlasWidth && r.y + r.h <= exp.atlasHeight);
      const key = `${r.x},${r.y}`;
      assert.equal(seen.has(key), false, `帧 ${i} 与其他帧矩形重叠`);
      seen.add(key);
    }
    assert.deepEqual(explosionFrameRect(0), { x: 0, y: 0, w: 512, h: 512 });
    assert.deepEqual(explosionFrameRect(3), { x: 1536, y: 0, w: 512, h: 512 });
    assert.deepEqual(explosionFrameRect(4), { x: 0, y: 512, w: 512, h: 512 });
    assert.deepEqual(explosionFrameRect(7), { x: 1536, y: 512, w: 512, h: 512 });
    assert.deepEqual(explosionFrameRect(99), { x: 1536, y: 512, w: 512, h: 512 });

    // 归一化进度
    assert.equal(explosionFrameProgress(0), 0);
    near(explosionFrameProgress(4), 4 / 7, 1e-12);
    assert.equal(explosionFrameProgress(7), 1);
  });

  it('殉爆焦痕与图集：512² 贴花、11 条裂纹 / 5 条余温 / 14 块残片，最大半径不越安全边', () => {
    const s = BASE_SCORCH_ART;
    assert.equal(s.file, 'base-destroyed-scorch.png');
    assert.equal(s.masterSize, 256);
    assert.equal(s.textureSize, 512);
    assert.equal(s.scale, 2);
    assert.deepEqual(s.anchor, { x: 256, y: 256 });
    assert.deepEqual(s.anchorMaster, { x: 128, y: 128 });
    assert.equal(s.crackCount, 11);
    assert.equal(s.emberCrackCount, 5);
    assert.equal(s.shardCount, 14);
    assert.ok(s.emberCrackCount < s.crackCount && s.emberCrackCount > 0);
    assert.equal(s.maxRadius, 240);
    assert.equal(s.safeMargin, 12);
    assert.ok(s.maxRadius + s.safeMargin <= s.textureSize / 2);

    // 胜利图集：三帧不重叠且完整落在 2048×1024 内
    const va = FINALE_ATLASES.victory;
    assert.equal(va.file, 'victory-atlas.png');
    assert.equal(va.width, 2048);
    assert.equal(va.height, 1024);
    const frames = [va.frames.rays, va.frames.emblem, va.frames.banner];
    assert.deepEqual(va.frames.rays, { x: 0, y: 0, w: 1024, h: 1024 });
    assert.deepEqual(va.frames.emblem, { x: 1024, y: 0, w: 512, h: 512 });
    assert.deepEqual(va.frames.banner, { x: 1024, y: 512, w: 1024, h: 320 });
    const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (let i = 0; i < frames.length; i += 1) {
      const f = frames[i];
      assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= va.width && f.y + f.h <= va.height);
      for (let j = i + 1; j < frames.length; j += 1) {
        assert.equal(overlap(f, frames[j]), false, `胜利图集帧 ${i} 与帧 ${j} 重叠`);
      }
    }

    // 平局图集：与胜利图集同布局，文件独立
    const da = FINALE_ATLASES.draw;
    assert.equal(da.file, 'draw-atlas.png');
    assert.equal(da.width, 2048);
    assert.equal(da.height, 1024);
    assert.deepEqual(da.frames.rays, { x: 0, y: 0, w: 1024, h: 1024 });
    assert.deepEqual(da.frames.emblem, { x: 1024, y: 0, w: 512, h: 512 });
    assert.deepEqual(da.frames.banner, { x: 1024, y: 512, w: 1024, h: 320 });

    // 文件清单包含全部核心产物
    const files = FINALE_ART_FILES.map((f) => f.file);
    for (const required of [
      'victory-rays.png',
      'victory-emblem.png',
      'victory-banner.png',
      'victory-atlas.png',
      'draw-rays.png',
      'draw-emblem.png',
      'draw-banner.png',
      'draw-atlas.png',
      'base-destroyed-explosion.png',
      'base-destroyed-scorch.png',
      'finale-atlas.json',
      'finale-sheet.png',
    ]) {
      assert.ok(files.includes(required), `文件清单缺少 ${required}`);
    }
  });

  it('模块边界：建模层零 DOM 零 import；贴图层只引用 ./finaleArtModel；接入入口存在', () => {
    const dir = path.join(root, 'src', 'finaleArt');
    const modelCode = fs.readFileSync(path.join(dir, 'finaleArtModel.ts'), 'utf8');
    const modelImports = [...modelCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.equal(modelImports.length, 0, `finaleArtModel.ts 应为纯数据模块，不应 import：${modelImports.join(', ')}`);
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'finaleArtTexture.ts'), 'utf8');
    const textureImports = [...textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual(textureImports, ['./finaleArtModel'], '贴图层只应引用 ./finaleArtModel');
    assert.equal(/from\s*['"]\.\.\/(game|unit|mapRenderer|base|baseAudio|weapons|chassis|turret)/.test(textureCode), false);
    assert.equal(/new\s+AudioContext/.test(textureCode), false);

    const indexCode = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
    assert.ok(indexCode.includes("export * from './finaleArtModel'"));
    assert.ok(indexCode.includes("export * from './finaleArtTexture'"));

    // 纯数据模型在无 DOM 的 Node 环境可直接使用
    assert.equal(typeof (globalThis as { document?: unknown }).document, 'undefined');
    assert.equal(BASE_EXPLOSION_ART.frames[3].key, 'shockwave');
    assert.equal(VICTORY_ART_EMBLEM.leafCountPerSide * 2, 22);

    // 预览页（开发资料，不参与成品构建） / 烘焙脚本
    const previewHtml = path.join(root, 'finale-preview.html');
    assert.ok(fs.existsSync(previewHtml), '缺少 finale-preview.html');
    const html = fs.readFileSync(previewHtml, 'utf8');
    assert.ok(html.includes('id="stage-canvas"'));
    assert.ok(html.includes('/src/finaleArt/preview.ts'));
    assert.ok(html.includes('终局美术'));
    const previewTs = fs.readFileSync(path.join(dir, 'preview.ts'), 'utf8');
    assert.ok(previewTs.includes('__finalePreviewReady'));

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    assert.equal(pkg.scripts?.['bake:finale'], 'node scripts/bake-finale-art.mjs');
  });

  it('烘焙产物：PNG 尺寸 / RGBA 与 finale-atlas.json 元数据、像素自检一致', () => {
    const jsonPath = path.join(finaleDir, 'finale-atlas.json');
    assert.ok(fs.existsSync(jsonPath), '缺少 finale-atlas.json，请先运行 npm run bake:finale');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    // 元数据
    assert.equal(json.meta.generator, 'scripts/bake-finale-art.mjs');
    assert.equal(json.meta.command, 'npm run bake:finale');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.sheet, { file: 'finale-sheet.png', width: 1800, height: 1200 });
    assert.deepEqual(json.meta.victoryAtlas, { file: 'victory-atlas.png', width: 2048, height: 1024 });
    assert.deepEqual(json.meta.drawAtlas, { file: 'draw-atlas.png', width: 2048, height: 1024 });
    assert.deepEqual(json.meta.explosionAtlas, { file: 'base-destroyed-explosion.png', width: 2048, height: 1024 });
    assert.deepEqual(json.palette, { ...FINALE_ART_PALETTE });

    // 胜利套件规格与源码同口径
    assert.equal(json.victory.rays.file, VICTORY_ART_RAYS.file);
    assert.equal(json.victory.rays.width, VICTORY_ART_RAYS.textureSize);
    assert.equal(json.victory.rays.height, VICTORY_ART_RAYS.textureSize);
    assert.deepEqual(json.victory.rays.anchor, VICTORY_ART_RAYS.anchor);
    assert.equal(json.victory.rays.primaryRayCount, 12);
    assert.equal(json.victory.rays.secondaryRayCount, 12);
    assert.deepEqual(json.victory.rays.ringRadii, [...VICTORY_ART_RAYS.ringRadii]);

    assert.equal(json.victory.emblem.file, VICTORY_ART_EMBLEM.file);
    assert.equal(json.victory.emblem.width, 512);
    assert.equal(json.victory.emblem.height, 512);
    assert.deepEqual(json.victory.emblem.anchor, { x: 256, y: 256 });
    assert.equal(json.victory.emblem.outerRadius, VICTORY_ART_EMBLEM.outerRadius);
    assert.equal(json.victory.emblem.leafCountPerSide, 11);
    assert.equal(json.victory.emblem.chevronHalfWidth, 84);
    assert.equal(json.victory.emblem.chevronHalfHeight, 78);

    assert.equal(json.victory.banner.file, VICTORY_ART_BANNER.file);
    assert.equal(json.victory.banner.width, 1024);
    assert.equal(json.victory.banner.height, 320);
    assert.deepEqual(json.victory.banner.anchor, { x: 512, y: 160 });
    assert.equal(json.victory.banner.title, 'VICTORY');
    assert.equal(json.victory.banner.plateHalfWidth, 350);
    assert.equal(json.victory.banner.plateHalfHeight, 108);
    assert.equal(json.victory.banner.tailReach, 474);
    assert.deepEqual(json.victory.atlas.frames, FINALE_ATLASES.victory.frames);

    // 平局套件规格与源码同口径
    assert.equal(json.draw.rays.file, DRAW_ART_RAYS.file);
    assert.equal(json.draw.rays.width, DRAW_ART_RAYS.textureSize);
    assert.deepEqual(json.draw.rays.anchor, DRAW_ART_RAYS.anchor);
    assert.equal(json.draw.emblem.file, DRAW_ART_EMBLEM.file);
    assert.equal(json.draw.emblem.width, DRAW_ART_EMBLEM.textureSize);
    assert.equal(json.draw.emblem.outerRadius, DRAW_ART_EMBLEM.outerRadius);
    assert.equal(json.draw.banner.file, DRAW_ART_BANNER.file);
    assert.equal(json.draw.banner.title, 'DRAW');
    assert.equal(json.draw.banner.subtitle, DRAW_ART_BANNER.subtitle);
    assert.deepEqual(json.draw.atlas.frames, FINALE_ATLASES.draw.frames);

    // 爆炸序列与源码同口径
    const exp = json.explosion;
    assert.equal(exp.file, BASE_EXPLOSION_ART.file);
    assert.equal(exp.cols, 4);
    assert.equal(exp.rows, 2);
    assert.equal(exp.frameCount, 8);
    assert.equal(exp.frameSize, 512);
    assert.equal(exp.width, 2048);
    assert.equal(exp.height, 1024);
    assert.deepEqual(exp.anchor, { x: 256, y: 256 });
    assert.equal(exp.frameDuration, 0.13);
    assert.equal(exp.totalDuration, 1.04);
    assert.equal(exp.maxRadius, 242);
    assert.equal(exp.safeMargin, 12);
    assert.equal(exp.frames.length, 8);
    for (const [i, frame] of exp.frames.entries()) {
      const src = BASE_EXPLOSION_ART.frames[i];
      assert.equal(frame.index, i);
      assert.equal(frame.key, src.key);
      assert.equal(frame.label, src.label);
      assert.equal(frame.time, src.time);
      assert.equal(frame.fireRadius, src.fireRadius);
      assert.equal(frame.intensity, src.intensity);
      assert.equal(frame.shockRadius, src.shockRadius);
      assert.equal(frame.shockAlpha, src.shockAlpha);
      assert.equal(frame.smoke, src.smoke);
      assert.equal(frame.debris, src.debris);
      assert.equal(frame.flash, src.flash);
      assert.equal(frame.file, 'base-destroyed-explosion.png');
      assert.deepEqual(frame.frame, explosionFrameRect(i));
    }

    // 焦痕与源码同口径
    assert.equal(json.scorch.file, BASE_SCORCH_ART.file);
    assert.equal(json.scorch.width, 512);
    assert.equal(json.scorch.height, 512);
    assert.deepEqual(json.scorch.anchor, { x: 256, y: 256 });
    assert.equal(json.scorch.crackCount, 11);
    assert.equal(json.scorch.emberCrackCount, 5);
    assert.equal(json.scorch.shardCount, 14);
    assert.equal(json.scorch.maxRadius, 240);
    assert.deepEqual(json.files, JSON.parse(JSON.stringify(FINALE_ART_FILES)));

    // PNG 文件头与大小
    const expectations: Array<[string, number, number, number]> = [
      ['victory-rays.png', 1024, 1024, 60 * 1024],
      ['victory-emblem.png', 512, 512, 30 * 1024],
      ['victory-banner.png', 1024, 320, 30 * 1024],
      ['victory-atlas.png', 2048, 1024, 200 * 1024],
      ['draw-rays.png', 1024, 1024, 60 * 1024],
      ['draw-emblem.png', 512, 512, 30 * 1024],
      ['draw-banner.png', 1024, 320, 30 * 1024],
      ['draw-atlas.png', 2048, 1024, 200 * 1024],
      ['base-destroyed-explosion.png', 2048, 1024, 200 * 1024],
      ['base-destroyed-scorch.png', 512, 512, 30 * 1024],
      ['finale-sheet.png', 1800, 1200, 200 * 1024],
    ];
    for (const [file, width, height, minBytes] of expectations) {
      const full = path.join(finaleDir, file);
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
    for (const key of ['rays', 'emblem', 'banner', 'drawRays', 'drawEmblem', 'drawBanner', 'scorch'] as const) {
      const st = stats[key];
      assert.ok(st.opaque > 60000, `${key} 不透明像素过少`);
      assert.ok(st.cornerAlpha.every((a: number) => a === 0), `${key} 四角应全透明`);
      assert.equal(st.inside, true, `${key} 应完整落在安全边内`);
      assert.ok(st.centerAlpha > 50, `${key} 中心应可见`);
    }
    assert.ok(stats.emblem.centerAlpha > 200);
    assert.ok(stats.banner.centerAlpha > 200);
    assert.ok(stats.drawEmblem.centerAlpha > 200);
    assert.ok(stats.drawBanner.centerAlpha > 200);
    assert.ok(stats.scorch.centerAlpha > 200);
    assert.equal(stats.frames.length, 8);
    for (const [i, f] of stats.frames.entries()) {
      assert.ok(f.opaque > 2500, `第 ${i} 帧不透明像素过少`);
      assert.ok(f.cornerAlpha.every((a: number) => a === 0), `第 ${i} 帧四角应全透明`);
      assert.equal(f.inside, true, `第 ${i} 帧应完整落在安全边内`);
      assert.ok(Math.abs(f.center.x - 256) <= 28 && Math.abs(f.center.y - 256) <= 28, `第 ${i} 帧重心应居中`);
    }
    assert.equal(stats.diffs.length, 7);
    for (const d of stats.diffs) {
      assert.ok(d.pixels > 6000, `帧 ${d.pair[0]}→${d.pair[1]} 差异过小（${d.pixels}）`);
    }
    assert.ok(stats.firstLast > 20000, '首末帧差异应足够大');
  });
});
