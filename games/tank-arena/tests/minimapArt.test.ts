/**
 * 小地图美术贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 建模规格：母版 128、烘焙 256 @2×、图集 3×3（768×768）、扫描扇面 512 / 有效半径 252 / 张角 0.95、
 *    网格块 128 无缝平铺；9 张精灵帧键名 / 文件名唯一、锚点与旋转约定齐全；
 * 2. 配色与基地美术 / 整合版 HUD 同口径：我方 #38BDF8、敌方 #FB7185，所有色值为合法 hex；
 * 3. 运行时贴图函数与颜色工具可导入、纯建模层零 DOM 依赖、贴图层不加载外部图片；
 * 4. 已烘焙 PNG 与 minimap-atlas.json 元数据一致：文件齐全、PNG 头尺寸 / RGBA 正确、图集帧不重叠且覆盖 3×3。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { BASE_ART_FACTIONS } from '../src/baseArt/baseArtModel';
import {
  MINIMAP_ART_GEOMETRY,
  MINIMAP_ART_MASTER,
  MINIMAP_ART_META,
  MINIMAP_ART_PALETTE,
  MINIMAP_ART_TEXTURE_SCALE,
  MINIMAP_ART_TEXTURE_SIZE,
  MINIMAP_ATLAS,
  MINIMAP_RUNTIME_ICON_SIZES,
  MINIMAP_SPRITE_FRAMES,
  MINIMAP_SWEEP_ART,
  getMinimapSpriteFrame,
  type MinimapSpriteKey,
} from '../src/minimapArt/minimapArtModel';
import {
  createMinimapArtTextures,
  mixHex,
  rgbaColor,
} from '../src/minimapArt/minimapArtTexture';

import { readPngHeader } from './helpers/common';
const root = process.cwd();
const outDir = path.join(root, 'public', 'assets', 'minimap');

const HEX_RE = /^#[0-9A-Fa-f]{6}$/;

describe('1. 小地图美术建模规格', () => {
  it('母版 / 烘焙 / 图集 / 扫描扇面 / 网格块尺寸自洽', () => {
    assert.equal(MINIMAP_ART_MASTER, 128);
    assert.equal(MINIMAP_ART_TEXTURE_SIZE, 256);
    assert.equal(MINIMAP_ART_TEXTURE_SCALE, 2);
    assert.equal(MINIMAP_ART_TEXTURE_SIZE, MINIMAP_ART_MASTER * MINIMAP_ART_TEXTURE_SCALE);

    assert.equal(MINIMAP_ATLAS.file, 'minimap-atlas.png');
    assert.equal(MINIMAP_ATLAS.cols, 3);
    assert.equal(MINIMAP_ATLAS.rows, 3);
    assert.equal(MINIMAP_ATLAS.frameSize, MINIMAP_ART_TEXTURE_SIZE);
    assert.equal(MINIMAP_ATLAS.width, MINIMAP_ART_TEXTURE_SIZE * 3);
    assert.equal(MINIMAP_ATLAS.height, MINIMAP_ART_TEXTURE_SIZE * 3);
    assert.equal(MINIMAP_ATLAS.width, 768);
    assert.equal(MINIMAP_ATLAS.height, 768);

    assert.equal(MINIMAP_SWEEP_ART.file, 'minimap-sweep.png');
    assert.equal(MINIMAP_SWEEP_ART.size, 512);
    assert.deepEqual({ ...MINIMAP_SWEEP_ART.center }, { x: 256, y: 256 });
    assert.equal(MINIMAP_SWEEP_ART.effectiveRadius, 252);
    assert.ok(MINIMAP_SWEEP_ART.effectiveRadius < MINIMAP_SWEEP_ART.size / 2, '有效半径应落在画布内');
    assert.ok(MINIMAP_SWEEP_ART.trailSpan > 0 && MINIMAP_SWEEP_ART.trailSpan < Math.PI / 2);
    assert.ok(MINIMAP_SWEEP_ART.slices >= 16);

    assert.equal(MINIMAP_ART_GEOMETRY.gridTile, 128);
    assert.ok(MINIMAP_ART_GEOMETRY.gridLineWidth > 0 && MINIMAP_ART_GEOMETRY.gridLineWidth < MINIMAP_ART_GEOMETRY.gridTile / 4);
    assert.ok(MINIMAP_ART_GEOMETRY.gridNodeSize > MINIMAP_ART_GEOMETRY.gridLineWidth);

    // 精灵几何全部落在 128 母版内
    const half = MINIMAP_ART_MASTER / 2;
    assert.ok(MINIMAP_ART_GEOMETRY.playerLength / 2 < half);
    assert.ok(MINIMAP_ART_GEOMETRY.playerHalfWidth < half);
    assert.ok(MINIMAP_ART_GEOMETRY.enemyLength / 2 < half);
    assert.ok(MINIMAP_ART_GEOMETRY.enemyHalfWidth < half);
    assert.ok(MINIMAP_ART_GEOMETRY.baseBox / 2 < half);
    assert.ok(MINIMAP_ART_GEOMETRY.pingRadius + 12 < half, '回波环含外发光应落在母版内');
    assert.ok(MINIMAP_ART_GEOMETRY.reticleRadius + 6 < half);
    assert.ok(MINIMAP_ART_GEOMETRY.frameCornerReach + 12 < MINIMAP_ART_MASTER);
  });

  it('9 张精灵帧键名 / 文件名唯一，图集帧铺满 3×3 且锚点与旋转约定正确', () => {
    assert.equal(MINIMAP_SPRITE_FRAMES.length, 9);
    assert.equal(MINIMAP_ART_META.spriteCount, 9);

    const keys = new Set<string>();
    const files = new Set<string>();
    const cells = new Set<string>();
    for (const frame of MINIMAP_SPRITE_FRAMES) {
      assert.ok(!keys.has(frame.key), `重复键名 ${frame.key}`);
      keys.add(frame.key);
      assert.ok(!files.has(frame.file), `重复文件名 ${frame.file}`);
      files.add(frame.file);
      assert.equal(frame.file, `minimap-${frame.key}.png`);
      assert.equal(frame.textureSize, MINIMAP_ART_TEXTURE_SIZE);
      assert.ok(frame.label.length > 0 && frame.note.length > 0);

      assert.equal(frame.atlas.w, MINIMAP_ART_TEXTURE_SIZE);
      assert.equal(frame.atlas.h, MINIMAP_ART_TEXTURE_SIZE);
      assert.equal(frame.atlas.x, frame.atlas.col * MINIMAP_ART_TEXTURE_SIZE);
      assert.equal(frame.atlas.y, frame.atlas.row * MINIMAP_ART_TEXTURE_SIZE);
      assert.ok(frame.atlas.x >= 0 && frame.atlas.x + frame.atlas.w <= MINIMAP_ATLAS.width);
      assert.ok(frame.atlas.y >= 0 && frame.atlas.y + frame.atlas.h <= MINIMAP_ATLAS.height);
      const cell = `${frame.atlas.col},${frame.atlas.row}`;
      assert.ok(!cells.has(cell), `图集帧重叠 ${cell}`);
      cells.add(cell);

      if (frame.key === 'frame-corner' || frame.key === 'grid') {
        assert.deepEqual(frame.anchor, { x: 0, y: 0 });
      } else {
        assert.deepEqual(frame.anchor, { x: MINIMAP_ART_TEXTURE_SIZE / 2, y: MINIMAP_ART_TEXTURE_SIZE / 2 });
      }
      const follows = frame.key === 'player' || frame.key === 'enemy';
      assert.equal(frame.rotation, follows ? 'follows-hull' : 'fixed');
    }
    assert.equal(cells.size, 9, '图集应恰好铺满 3×3 九格');

    for (const col of [0, 1, 2]) {
      for (const row of [0, 1, 2]) {
        assert.ok(cells.has(`${col},${row}`), `图集缺少格 (${col},${row})`);
      }
    }

    const expectedKeys: MinimapSpriteKey[] = [
      'player',
      'enemy',
      'base-player',
      'base-enemy',
      'ping-player',
      'ping-enemy',
      'reticle',
      'frame-corner',
      'grid',
    ];
    assert.deepEqual([...keys].sort(), [...expectedKeys].sort());

    const playerFrame = getMinimapSpriteFrame('player');
    assert.equal(playerFrame.file, 'minimap-player.png');
    assert.throws(() => getMinimapSpriteFrame('nope' as MinimapSpriteKey), /未知小地图精灵帧/);

    // 运行时图标尺寸均为正数且回波环有扩散区间
    for (const v of Object.values(MINIMAP_RUNTIME_ICON_SIZES)) assert.ok(v > 0);
    assert.ok(MINIMAP_RUNTIME_ICON_SIZES.pingEndRadius > MINIMAP_RUNTIME_ICON_SIZES.pingStartRadius);
  });
});

describe('2. 配色与基地美术 / HUD 同口径', () => {
  it('我方 / 敌方识别色与基地美术一致，所有调色板色值为合法 hex', () => {
    assert.equal(MINIMAP_ART_PALETTE.player.toUpperCase(), BASE_ART_FACTIONS.player.accent.toUpperCase());
    assert.equal(MINIMAP_ART_PALETTE.enemy.toUpperCase(), BASE_ART_FACTIONS.enemy.accent.toUpperCase());
    assert.equal(MINIMAP_ART_PALETTE.player, '#38BDF8');
    assert.equal(MINIMAP_ART_PALETTE.enemy, '#FB7185');
    assert.equal(MINIMAP_ART_PALETTE.sweep, '#22D3EE');
    assert.equal(MINIMAP_ART_PALETTE.void, '#050B15');

    for (const [name, value] of Object.entries(MINIMAP_ART_PALETTE)) {
      assert.match(value, HEX_RE, `调色板 ${name} 色值非法: ${value}`);
    }
  });

  it('颜色工具：hex → rgba 与双色插值正确', () => {
    assert.equal(rgbaColor('#38BDF8', 0.5), 'rgba(56, 189, 248, 0.5)');
    assert.equal(rgbaColor('#FB7185', 2), 'rgba(251, 113, 133, 1)');
    assert.equal(rgbaColor('#FB7185', -1), 'rgba(251, 113, 133, 0)');
    assert.equal(mixHex('#000000', '#FFFFFF', 0), '#000000');
    assert.equal(mixHex('#000000', '#FFFFFF', 1), '#FFFFFF');
    assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  });
});

describe('3. 模块边界与运行时接入', () => {
  it('贴图层导出运行时贴图集工厂，且不加载外部图片 / 网络资源', () => {
    assert.equal(typeof createMinimapArtTextures, 'function');
    const textureSrc = fs.readFileSync(path.join(root, 'src', 'minimapArt', 'minimapArtTexture.ts'), 'utf8');
    assert.ok(!textureSrc.includes('new Image'), '贴图层应为纯程序化绘制，不加载图片');
    assert.ok(!textureSrc.includes('fetch('), '贴图层不应发起网络请求');
    assert.ok(textureSrc.includes('export function createMinimapArtTextures'));
    assert.ok(textureSrc.includes('export function paintMinimapTerrain'));
    assert.ok(textureSrc.includes('export function paintMinimapWall'));
  });

  it('纯建模层零 DOM 依赖；运行时小地图已接入美术贴图模块', () => {
    const modelSrc = fs.readFileSync(path.join(root, 'src', 'minimapArt', 'minimapArtModel.ts'), 'utf8');
    assert.ok(!/\bdocument\b/.test(modelSrc), '建模数据不应依赖 document');
    assert.ok(!/\bwindow\b/.test(modelSrc), '建模数据不应依赖 window');

    const minimapSrc = fs.readFileSync(path.join(root, 'src', 'game', 'minimap.ts'), 'utf8');
    assert.ok(minimapSrc.includes("from '../minimapArt'"), '运行时小地图应引用 minimapArt');
    assert.ok(minimapSrc.includes('createMinimapArtTextures'), '运行时小地图应创建贴图集');
    assert.ok(minimapSrc.includes('paintMinimapTerrain'), '运行时小地图应使用雷达风格地形贴图');
    assert.ok(minimapSrc.includes('paintMinimapWall'), '运行时小地图应使用雷达风格墙体贴图');
    assert.ok(minimapSrc.includes('paintMinimapFrame'), '运行时小地图应使用美术边框');
    assert.ok(!minimapSrc.includes('drawShells'), '小地图不应绘制炮弹轨迹');
  });
});

describe('4. 已烘焙 PNG 与图集元数据一致', () => {
  it('精灵 / 扫描扇面 / 图集 / 总图 PNG 齐全且尺寸与 RGBA 格式正确', () => {
    for (const frame of MINIMAP_SPRITE_FRAMES) {
      const file = path.join(outDir, frame.file);
      assert.ok(fs.existsSync(file), `缺少烘焙文件 ${frame.file}`);
      const header = readPngHeader(file);
      assert.equal(header.width, frame.textureSize, `${frame.file} 宽度`);
      assert.equal(header.height, frame.textureSize, `${frame.file} 高度`);
      assert.equal(header.bitDepth, 8);
      assert.equal(header.colorType, 6, `${frame.file} 应为 RGBA`);
      assert.ok(fs.statSync(file).size > 1024, `${frame.file} 内容过小`);
    }

    const sweepHeader = readPngHeader(path.join(outDir, MINIMAP_SWEEP_ART.file));
    assert.equal(sweepHeader.width, MINIMAP_SWEEP_ART.size);
    assert.equal(sweepHeader.height, MINIMAP_SWEEP_ART.size);
    assert.equal(sweepHeader.colorType, 6);

    const atlasHeader = readPngHeader(path.join(outDir, MINIMAP_ATLAS.file));
    assert.equal(atlasHeader.width, MINIMAP_ATLAS.width);
    assert.equal(atlasHeader.height, MINIMAP_ATLAS.height);
    assert.equal(atlasHeader.colorType, 6);

    const sheetPath = path.join(outDir, 'minimap-sheet.png');
    assert.ok(fs.existsSync(sheetPath), '缺少展示总图 minimap-sheet.png');
    const sheetHeader = readPngHeader(sheetPath);
    assert.ok(sheetHeader.width >= 1200 && sheetHeader.height >= 800, '展示总图尺寸过小');
    assert.ok(fs.statSync(sheetPath).size > 50 * 1024, '展示总图内容过小');
  });

  it('minimap-atlas.json 与建模规格、帧矩形、调色板一致', () => {
    const jsonPath = path.join(outDir, 'minimap-atlas.json');
    assert.ok(fs.existsSync(jsonPath), '缺少 minimap-atlas.json');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as {
      meta: {
        image: string;
        format: string;
        size: { w: number; h: number };
        cols: number;
        rows: number;
        frameSize: number;
        masterSize: number;
        textureSize: number;
        scale: number;
        anchor: { x: number; y: number };
        sweep: Record<string, unknown>;
        grid: { file: string; tileSize: number; seamless: boolean };
        palette: Record<string, string>;
        runtimeIconSizes: Record<string, number>;
      };
      frames: Record<
        string,
        {
          file: string;
          label: string;
          textureSize: number;
          anchor: { x: number; y: number };
          rotation: string;
          atlasFrame: { x: number; y: number; w: number; h: number };
        }
      >;
    };

    const meta = json.meta;
    assert.equal(meta.image, MINIMAP_ATLAS.file);
    assert.equal(meta.format, 'RGBA');
    assert.deepEqual(meta.size, { w: MINIMAP_ATLAS.width, h: MINIMAP_ATLAS.height });
    assert.equal(meta.cols, MINIMAP_ATLAS.cols);
    assert.equal(meta.rows, MINIMAP_ATLAS.rows);
    assert.equal(meta.frameSize, MINIMAP_ATLAS.frameSize);
    assert.equal(meta.masterSize, MINIMAP_ART_MASTER);
    assert.equal(meta.textureSize, MINIMAP_ART_TEXTURE_SIZE);
    assert.equal(meta.scale, MINIMAP_ART_TEXTURE_SCALE);
    assert.deepEqual(meta.anchor, { x: MINIMAP_ART_TEXTURE_SIZE / 2, y: MINIMAP_ART_TEXTURE_SIZE / 2 });

    // 扫描扇面与网格规格
    assert.equal(meta.sweep.file, MINIMAP_SWEEP_ART.file);
    assert.equal(meta.sweep.size, MINIMAP_SWEEP_ART.size);
    assert.equal(meta.sweep.effectiveRadius, MINIMAP_SWEEP_ART.effectiveRadius);
    assert.equal(meta.sweep.trailSpan, MINIMAP_SWEEP_ART.trailSpan);
    assert.equal(meta.sweep.slices, MINIMAP_SWEEP_ART.slices);
    assert.equal(meta.grid.file, 'minimap-grid.png');
    assert.equal(meta.grid.tileSize, MINIMAP_ART_GEOMETRY.gridTile);
    assert.equal(meta.grid.seamless, true);

    // 调色板与运行时尺寸
    assert.deepEqual(meta.palette, { ...MINIMAP_ART_PALETTE });
    assert.deepEqual(meta.runtimeIconSizes, { ...MINIMAP_RUNTIME_ICON_SIZES });

    // 帧表与建模规格一一对应
    assert.deepEqual(Object.keys(json.frames).sort(), MINIMAP_SPRITE_FRAMES.map((f) => f.key).sort());
    const used = new Set<string>();
    for (const frame of MINIMAP_SPRITE_FRAMES) {
      const entry = json.frames[frame.key];
      assert.ok(entry, `图集缺少帧 ${frame.key}`);
      assert.equal(entry.file, frame.file);
      assert.equal(entry.label, frame.label);
      assert.equal(entry.textureSize, frame.textureSize);
      assert.equal(entry.rotation, frame.rotation);
      assert.deepEqual(entry.anchor, { ...frame.anchor });
      assert.deepEqual(entry.atlasFrame, {
        x: frame.atlas.x,
        y: frame.atlas.y,
        w: frame.atlas.w,
        h: frame.atlas.h,
      });
      assert.ok(entry.atlasFrame.x >= 0 && entry.atlasFrame.x + entry.atlasFrame.w <= MINIMAP_ATLAS.width);
      assert.ok(entry.atlasFrame.y >= 0 && entry.atlasFrame.y + entry.atlasFrame.h <= MINIMAP_ATLAS.height);
      const cell = `${entry.atlasFrame.x},${entry.atlasFrame.y}`;
      assert.ok(!used.has(cell), `图集帧重叠: ${cell}`);
      used.add(cell);
    }
    assert.equal(used.size, 9);
  });
});
