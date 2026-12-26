/**
 * 地图美术建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 12 种地形、7 张主题地面、7 种墙体美术模型与机制表（TERRAIN_SPECS / BIOME_PALETTES / WALL_SPECS）一一对应；
 * 2. 颜色口径一致（主色/识别色沿用机制色），可摧毁墙 3 档破损、不可摧毁墙仅 1 档；
 * 3. 平铺周期参数整除 256 母版，图集布局（19 帧 / 7×3）全部在画布内且不重叠；
 * 4. 建模/贴图模块零外部资产目录依赖；
 * 5. 已烘焙 PNG 与 terrain-atlas.json / wall-atlas.json 尺寸、帧矩形、元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BIOME_IDS,
  BIOME_PALETTES,
  T_LAVA,
  TERRAIN_SPECS,
  WALL_SPECS,
  getTerrainSpec,
  getWallSpec,
} from '../src/mapTerrain';
import { getTerrainAtPoint } from '../src/mapModel';
import { MAP_CATALOG, buildMapByBiome } from '../src/maps';
import {
  LAVA_ERUPTION_DURATION,
  buildLavaEmitters,
  buildWallChains,
  sampleLavaEruption,
  wallTextureScale,
} from '../src/mapArt/texturedMap';
import {
  GROUND_ART_MODELS,
  GROUND_ART_ORDER,
  MAP_ART_TILE_SIZE,
  MAP_ART_TEXTURE_META,
  TERRAIN_ART_MODELS,
  TERRAIN_ART_ORDER,
  TERRAIN_ATLAS_COLS,
  TERRAIN_ATLAS_FRAME_COUNT,
  TERRAIN_ATLAS_HEIGHT,
  TERRAIN_ATLAS_ROWS,
  TERRAIN_ATLAS_WIDTH,
  WALL_ART_MODELS,
  WALL_ART_ORDER,
  WALL_ATLAS_COLS,
  WALL_ATLAS_HEIGHT,
  WALL_ATLAS_ROWS,
  WALL_ATLAS_WIDTH,
  WALL_DAMAGE_LABELS,
  expectedTerrainArtKeys,
  expectedWallArtKeys,
  getGroundArt,
  getTerrainArt,
  getWallArt,
  groundTileFileName,
  terrainAtlasFrame,
  terrainTileFileName,
  wallAtlasFrame,
  wallTileFileName,
} from '../src/mapArt';

import { readPngHeader } from './helpers/common';
const root = process.cwd();

describe('地图美术建模与贴图', () => {
  it('12 种地形美术模型与机制表一一对应，主色/识别色与机制同口径', () => {
    assert.equal(MAP_ART_TILE_SIZE, 256);
    assert.deepEqual([...TERRAIN_ART_ORDER], expectedTerrainArtKeys());
    assert.equal(TERRAIN_ART_ORDER.length, 12);
    assert.ok(!TERRAIN_ART_ORDER.includes('ground'), '基础地面由 7 张主题地面贴图承担，不单列地形贴图');

    for (const key of TERRAIN_ART_ORDER) {
      const model = getTerrainArt(key);
      assert.equal(TERRAIN_ART_MODELS[key], model);
      const spec = TERRAIN_SPECS.find((t) => t.key === key);
      assert(spec, `TERRAIN_SPECS 缺少 ${key}`);
      assert.equal(model.terrainId, spec.id, `${key} terrainId 与机制表不一致`);
      assert.equal(model.name, spec.name, `${key} 名称与机制表不一致`);
      assert.equal(model.accentColor, spec.accentColor, `${key} 识别色应与机制 accentColor 一致`);
      assert.ok(model.layers.length >= 3, `${key} 图案层偏少`);
      assert.ok(model.designNote.length > 8, `${key} 缺少设计说明`);
      assert.ok(model.tags.length >= 1, `${key} 缺少机制标签`);
      if (spec.lethalToTank) assert.ok(model.tags.includes('致命'), `${key} 致命地形应标注「致命」`);
      if (spec.visionMode === 'conceal') assert.ok(model.tags.includes('隐蔽'), `${key} 隐蔽地形应标注「隐蔽」`);
      if (spec.visionMode === 'block') assert.ok(model.tags.includes('遮挡视线'), `${key} 遮挡地形应标注「遮挡视线」`);
    }

    // 无缝周期参数：分缝 / 波纹 / 木板行数必须整除母版边长
    for (const key of TERRAIN_ART_ORDER) {
      for (const layer of getTerrainArt(key).layers) {
        assert(Number.isInteger(layer.count) && layer.count > 0, `${key} 图案层 count 必须为正整数`);
        if (layer.kind === 'grid') {
          assert.equal(MAP_ART_TILE_SIZE % layer.count, 0, `${key} 分缝数必须整除 256`);
          assert.equal(layer.size, MAP_ART_TILE_SIZE / layer.count, `${key} 分缝单元尺寸应与周期一致`);
        }
        if (layer.kind === 'planks') {
          assert.equal(MAP_ART_TILE_SIZE % layer.count, 0, `${key} 木板行数必须整除 256`);
        }
        assert(layer.alpha > 0 && layer.alpha <= 1, `${key} 图案层透明度越界`);
      }
    }
  });

  it('7 张主题地面贴图模型覆盖全部主题，颜色与主题色板一致', () => {
    assert.deepEqual([...GROUND_ART_ORDER], [...BIOME_IDS]);
    for (const biome of GROUND_ART_ORDER) {
      const model = getGroundArt(biome);
      assert.equal(GROUND_ART_MODELS[biome], model);
      const palette = BIOME_PALETTES[biome];
      assert.equal(model.baseColor, palette.groundColor, `${biome} 主底色应与 groundColor 一致`);
      assert.equal(model.altColor, palette.groundAltColor, `${biome} 次底色应与 groundAltColor 一致`);
      assert.equal(model.accentColor, palette.accentColor, `${biome} 识别色应与 accentColor 一致`);
      assert.ok(model.layers.length >= 3, `${biome} 地面图案层偏少`);
      assert.ok(model.designNote.length > 8, `${biome} 缺少设计说明`);
      for (const layer of model.layers) {
        if (layer.kind === 'grid') {
          assert.equal(MAP_ART_TILE_SIZE % layer.count, 0, `${biome} 地面分缝数必须整除 256`);
          assert.equal(layer.size, MAP_ART_TILE_SIZE / layer.count, `${biome} 地面分缝单元尺寸应与周期一致`);
        }
      }
    }
  });

  it('7 种墙体材质模型与机制表一致：可摧毁墙 3 档破损、不可摧毁墙仅 1 档', () => {
    assert.deepEqual([...WALL_ART_ORDER], expectedWallArtKeys());
    assert.equal(WALL_ART_ORDER.length, 7);
    const patterns = new Set<string>();
    const unitDivides = (v: number): boolean => Number.isInteger(v) && v > 0 && MAP_ART_TILE_SIZE % v === 0;

    for (const key of WALL_ART_ORDER) {
      const model = getWallArt(key);
      assert.equal(WALL_ART_MODELS[key], model);
      const spec = WALL_SPECS.find((w) => w.key === key);
      assert(spec, `WALL_SPECS 缺少 ${key}`);
      assert.equal(model.wallId, spec.id);
      assert.equal(model.name, spec.name);
      assert.equal(model.destructible, spec.destructible, `${key} 可摧毁标记与机制表不一致`);
      assert.equal(model.baseColor, spec.color, `${key} 主色应与机制色一致`);
      assert.equal(model.accentColor, spec.accentColor, `${key} 识别色应与机制色一致`);
      assert(unitDivides(model.unitW) && unitDivides(model.unitH), `${key} 纹样单元必须整除 256 以保证无缝`);
      assert(model.visualRowCells > 0 && model.visualRowCells <= 4, `${key} 视觉行高应在合理范围`);
      assert.match(model.outlineColor, /^#[0-9a-fA-F]{6}$/, `${key} 缺少合法描边色`);
      assert(model.outlineExtra > 0 && model.outlineExtra <= 0.4, `${key} 描边外扩宽度应在合理范围`);
      assert(model.endCap === 'round' || model.endCap === 'flat', `${key} 端头形态无效`);
      assert.ok(model.designNote.length > 8, `${key} 缺少设计说明`);
      patterns.add(model.pattern);

      if (model.destructible) {
        assert.equal(model.damageStates.length, 3, `${key} 可摧毁墙应有 3 档破损`);
        assert.deepEqual(model.damageStates.map((s) => s.level), [0, 1, 2]);
        assert.deepEqual(model.damageStates.map((s) => s.label), [...WALL_DAMAGE_LABELS]);
        const [d0, d1, d2] = model.damageStates;
        assert.equal(d0.cracks, 0);
        assert.equal(d0.missing, 0);
        assert(d1.cracks > 0 && d1.missing > 0, `${key} 受损档应出现裂纹与缺口`);
        assert(d2.cracks > d1.cracks && d2.missing > d1.missing, `${key} 濒毁档应比受损档更严重`);
      } else {
        assert.equal(model.damageStates.length, 1, `${key} 不可摧毁墙只保留完好档`);
        assert.equal(model.damageStates[0].level, 0);
        assert.equal(model.damageStates[0].cracks, 0);
        assert.equal(model.damageStates[0].missing, 0);
      }
    }
    assert.equal(patterns.size, WALL_ART_ORDER.length, '7 种墙体应使用各不相同的材质纹样');
    const outlineColors = new Set(WALL_ART_ORDER.map((key) => WALL_ART_MODELS[key].outlineColor));
    assert.equal(outlineColors.size, WALL_ART_ORDER.length, '7 种墙体应各用独立描边色（不再混用深木褐）');
    const roundCaps = WALL_ART_ORDER.filter((key) => WALL_ART_MODELS[key].endCap === 'round');
    assert.deepEqual(roundCaps, ['ice-wall', 'sandbag', 'rock'], '圆润端头应只用于冰 / 沙袋 / 岩石，木 / 砖 / 钢 / 承重为平切端头');
  });

  it('墙体渲染遵循美术建模：按材质取描边色 / 外扩 / 端头，不再统一深木褐描边或识别虚线', () => {
    const code = fs.readFileSync(path.join(root, 'src/mapArt', 'texturedMap.ts'), 'utf8');
    assert.ok(!code.includes('63, 42, 29'), '不应再硬编码深木褐描边');
    assert.ok(!code.includes('setLineDash([0.8, 0.56])'), '不应再绘制横贯墙面的识别虚线');
    assert.ok(code.includes('model.outlineColor'), '描边色应取自 WallArtModel.outlineColor');
    assert.ok(code.includes('model.endCap'), '端头形态应取自 WallArtModel.endCap');
    assert.ok(code.includes('export function paintTexturedWalls'), '应导出与预览共用的墙体绘制入口');
  });

  it('图集布局：地形/地面 19 帧（5×4）与墙体 7×3 帧全部落在画布内且互不重叠', () => {
    assert.equal(TERRAIN_ATLAS_COLS, 5);
    assert.equal(TERRAIN_ATLAS_ROWS, 4);
    assert.equal(TERRAIN_ATLAS_WIDTH, 1280);
    assert.equal(TERRAIN_ATLAS_HEIGHT, 1024);
    assert.equal(TERRAIN_ATLAS_FRAME_COUNT, 7 + 12);
    assert.ok(TERRAIN_ATLAS_FRAME_COUNT <= TERRAIN_ATLAS_COLS * TERRAIN_ATLAS_ROWS);

    const seen = new Set<string>();
    for (let i = 0; i < TERRAIN_ATLAS_FRAME_COUNT; i += 1) {
      const f = terrainAtlasFrame(i);
      assert.equal(f.w, MAP_ART_TILE_SIZE);
      assert.equal(f.h, MAP_ART_TILE_SIZE);
      assert(f.x >= 0 && f.y >= 0 && f.x + f.w <= TERRAIN_ATLAS_WIDTH && f.y + f.h <= TERRAIN_ATLAS_HEIGHT);
      assert.equal(f.x % MAP_ART_TILE_SIZE, 0);
      assert.equal(f.y % MAP_ART_TILE_SIZE, 0);
      const sig = `${f.x},${f.y}`;
      assert(!seen.has(sig), `地形图集帧重叠于 ${sig}`);
      seen.add(sig);
    }

    assert.equal(WALL_ATLAS_COLS, 7);
    assert.equal(WALL_ATLAS_ROWS, 3);
    assert.equal(WALL_ATLAS_WIDTH, 1792);
    assert.equal(WALL_ATLAS_HEIGHT, 768);
    const seenW = new Set<string>();
    for (let col = 0; col < WALL_ART_ORDER.length; col += 1) {
      for (let level = 0; level < WALL_ATLAS_ROWS; level += 1) {
        const f = wallAtlasFrame(col, level);
        assert.equal(f.w, MAP_ART_TILE_SIZE);
        assert.equal(f.h, MAP_ART_TILE_SIZE);
        assert(f.x >= 0 && f.y >= 0 && f.x + f.w <= WALL_ATLAS_WIDTH && f.y + f.h <= WALL_ATLAS_HEIGHT);
        const sig = `${f.x},${f.y}`;
        assert(!seenW.has(sig), `墙体图集帧重叠于 ${sig}`);
        seenW.add(sig);
      }
    }

    assert.equal(MAP_ART_TEXTURE_META.tileSize, MAP_ART_TILE_SIZE);
    assert.equal(MAP_ART_TEXTURE_META.terrainAtlas.width, TERRAIN_ATLAS_WIDTH);
    assert.equal(MAP_ART_TEXTURE_META.wallAtlas.height, WALL_ATLAS_HEIGHT);
  });

  it('墙体贴图按墙厚对齐整数行：任意墙厚下墙厚方向恰好铺满整数行纹样', () => {
    const thicknesses = [2.4, 2.625, 2.98, 3.15, 3.57, 4.09, 5.4, 6.25];
    for (const key of WALL_ART_ORDER) {
      const model = getWallArt(key);
      for (const t of thicknesses) {
        const s = wallTextureScale(model, t);
        assert(s > 0);
        const rows = t / (model.unitH * s);
        assert(Math.abs(rows - Math.round(rows)) < 1e-9, `${key} 墙厚 ${t} 未铺满整数行（rows=${rows}）`);
        assert(Math.round(rows) >= 1);
        // 行高不应被缩放得离谱（视觉行高目标值的 0.55~1.8 倍之间）
        const rowHeight = model.unitH * s;
        assert(rowHeight > model.visualRowCells * 0.55 && rowHeight < model.visualRowCells * 1.8, `${key} 行高 ${rowHeight} 偏离目标 ${model.visualRowCells}`);
      }
    }
  });

  it('连续墙链：7 张地图的胶囊墙段全部恰好被覆盖一次，同链材质与厚度一致', () => {
    for (const meta of MAP_CATALOG) {
      const map = buildMapByBiome(meta.biome);
      const capsules = map.walls.filter((w) => w.shape === 'capsule');
      const chains = buildWallChains(map.walls);
      let covered = 0;
      for (const chain of chains) {
        assert(chain.points.length >= 2, `${meta.biome} 墙链点数不足`);
        if (chain.closed) assert(chain.points.length >= 3, `${meta.biome} 闭合墙链至少 3 点`);
        assert(getWallSpec(chain.wallId), `${meta.biome} 墙链材质无效`);
        assert(chain.thickness > 0);
        covered += chain.closed ? chain.points.length : chain.points.length - 1;
      }
      assert.equal(covered, capsules.length, `${meta.biome} 墙链覆盖段数与胶囊墙段数不一致`);
      // 链数不超过段数（合并后应更少或相等）
      assert(chains.length <= capsules.length);
      if (capsules.length > 0) assert(chains.length < capsules.length, `${meta.biome} 相邻墙段应被合并成更少的连续墙链`);
    }
  });

  it('岩浆喷发口：只撒布在岩浆地形内，含岩浆地图非空、无岩浆地图为空，且确定性可复现', () => {
    for (const meta of MAP_CATALOG) {
      const map = buildMapByBiome(meta.biome);
      const hasLava = map.terrains.some((t) => t.terrainId === T_LAVA);
      const emitters = buildLavaEmitters(map);
      const again = buildLavaEmitters(map);
      assert.deepEqual(emitters, again, `${meta.biome} 喷发口应确定性生成`);
      if (!hasLava) {
        assert.equal(emitters.length, 0, `${meta.biome} 无岩浆不应有喷发口`);
        continue;
      }
      assert(emitters.length > 0, `${meta.biome} 岩浆地图应有喷发口`);
      assert(emitters.length <= 26);
      for (const e of emitters) {
        assert.equal(getTerrainAtPoint(map, e.x, e.y), T_LAVA, `${meta.biome} 喷发口 (${e.x.toFixed(1)}, ${e.y.toFixed(1)}) 应落在岩浆上`);
        assert(e.period > LAVA_ERUPTION_DURATION, '喷发周期应长于单次喷发时长');
        assert(e.phase >= 0 && e.phase < e.period);
      }
    }
  });

  it('岩浆喷发节律：周期内先静默后喷发，进度 0→1 单调推进且负时间稳定', () => {
    const emitter = { x: 10, y: 10, period: 6, phase: 0, seed: 123 };
    const s0 = sampleLavaEruption(emitter, 0);
    assert.equal(s0.active, true);
    assert.equal(s0.progress, 0);
    const mid = sampleLavaEruption(emitter, LAVA_ERUPTION_DURATION / 2);
    assert.equal(mid.active, true);
    assert(Math.abs(mid.progress - 0.5) < 1e-9);
    const after = sampleLavaEruption(emitter, LAVA_ERUPTION_DURATION + 0.2);
    assert.equal(after.active, false);
    assert.equal(after.progress, 0);
    const next = sampleLavaEruption(emitter, 6 + 0.1);
    assert.equal(next.active, true);
    assert(next.progress > 0 && next.progress < 1);
    const neg = sampleLavaEruption(emitter, -1);
    assert.equal(neg.active, false);
  });

  it('地图美术建模与贴图模块零外部资产目录依赖', () => {
    const artDir = path.join(root, 'src/mapArt');
    for (const f of ['mapArtModel.ts', 'mapArtTexture.ts']) {
      const code = fs.readFileSync(path.join(artDir, f), 'utf8');
      for (const match of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        const target = match[1];
        const allowed = target.startsWith('./') || target === '../mapTerrain';
        assert(allowed, `${f} 不应 import 外部模块 ${target}`);
      }
      assert(!/bounce|ricochet/i.test(code), `${f} 不应包含反弹标识符`);
    }
  });

  it('烘焙产物 PNG 与两套图集 JSON 坐标一致', () => {
    const dir = path.join(root, 'public/assets/maps');
    const terrainJsonPath = path.join(dir, 'terrain-atlas.json');
    const wallJsonPath = path.join(dir, 'wall-atlas.json');
    assert(fs.existsSync(terrainJsonPath) && fs.existsSync(wallJsonPath), '请先运行 npm run bake:maps');

    const terrainJson = JSON.parse(fs.readFileSync(terrainJsonPath, 'utf8'));
    const wallJson = JSON.parse(fs.readFileSync(wallJsonPath, 'utf8'));

    // ── 元数据 ──
    assert.equal(terrainJson.meta.image, 'terrain-atlas.png');
    assert.equal(terrainJson.meta.tileSize, 256);
    assert.equal(terrainJson.meta.tileable, true);
    assert.deepEqual(terrainJson.meta.grid, { cols: 5, rows: 4 });
    assert.deepEqual(terrainJson.meta.size, { w: 1280, h: 1024 });
    assert.equal(wallJson.meta.image, 'wall-atlas.png');
    assert.equal(wallJson.meta.tileSize, 256);
    assert.equal(wallJson.meta.tileable, true);
    assert.deepEqual(wallJson.meta.grid, { cols: 7, rows: 3 });
    assert.deepEqual(wallJson.meta.size, { w: 1792, h: 768 });
    assert.deepEqual(wallJson.meta.rowLabels, [...WALL_DAMAGE_LABELS]);

    // ── 图集与总览 PNG ──
    const tAtlas = readPngHeader(path.join(dir, 'terrain-atlas.png'));
    assert.deepEqual([tAtlas.width, tAtlas.height, tAtlas.colorType], [1280, 1024, 6]);
    const wAtlas = readPngHeader(path.join(dir, 'wall-atlas.png'));
    assert.deepEqual([wAtlas.width, wAtlas.height, wAtlas.colorType], [1792, 768, 6]);
    const sheet = readPngHeader(path.join(dir, 'map-art-sheet.png'));
    assert.deepEqual([sheet.width, sheet.height, sheet.colorType], [1880, 1560, 6]);

    // ── 地形/地面帧：前 7 帧主题地面，其后 12 帧地形 ──
    assert.equal(Object.keys(terrainJson.frames).length, TERRAIN_ATLAS_FRAME_COUNT);
    GROUND_ART_ORDER.forEach((biome, i) => {
      const m = getGroundArt(biome);
      const frame = terrainJson.frames[`ground:${biome}`];
      assert(frame, `terrain-atlas.json 缺少 ground:${biome}`);
      assert.equal(frame.kind, 'ground');
      assert.equal(frame.file, groundTileFileName(biome));
      assert.deepEqual(frame.frame, terrainAtlasFrame(i));
      assert.equal(frame.baseColor, m.baseColor);
      assert.equal(frame.accentColor, m.accentColor);
      const png = readPngHeader(path.join(dir, groundTileFileName(biome)));
      assert.deepEqual([png.width, png.height, png.colorType], [256, 256, 6]);
    });
    TERRAIN_ART_ORDER.forEach((key, i) => {
      const m = getTerrainArt(key);
      const spec = getTerrainSpec(m.terrainId);
      const frame = terrainJson.frames[`terrain:${key}`];
      assert(frame, `terrain-atlas.json 缺少 terrain:${key}`);
      assert.equal(frame.kind, 'terrain');
      assert.equal(frame.file, terrainTileFileName(key));
      assert.deepEqual(frame.frame, terrainAtlasFrame(GROUND_ART_ORDER.length + i));
      assert.equal(frame.terrainId, m.terrainId);
      assert.equal(frame.accentColor, spec.accentColor);
      assert.deepEqual(frame.tags, [...m.tags]);
      assert.equal(frame.lethalToTank, spec.lethalToTank);
      assert.equal(frame.blocksBullet, spec.blocksBullet);
      assert.equal(frame.visionMode, spec.visionMode);
      const png = readPngHeader(path.join(dir, terrainTileFileName(key)));
      assert.deepEqual([png.width, png.height, png.colorType], [256, 256, 6]);
    });

    // ── 墙体帧：7 列 × 有效破损档位 ──
    assert.equal(Object.keys(wallJson.frames).length, WALL_ART_ORDER.length);
    WALL_ART_ORDER.forEach((key, col) => {
      const m = getWallArt(key);
      const spec = getWallSpec(m.wallId);
      const frame = wallJson.frames[key];
      assert(frame, `wall-atlas.json 缺少 ${key}`);
      assert.equal(frame.wallId, m.wallId);
      assert.equal(frame.destructible, m.destructible);
      assert.equal(frame.pattern, m.pattern);
      assert.equal(frame.file, wallTileFileName(key));
      assert.equal(frame.baseColor, m.baseColor);
      assert.equal(frame.accentColor, m.accentColor);
      const expectedShots = Object.fromEntries(
        Object.entries(spec?.shotsToBreak ?? {}).map(([k, v]) => [k, Number.isFinite(v) ? v : null]),
      );
      assert.deepEqual(frame.shotsToBreak, expectedShots, `${key} 破拆发数标注与机制表不一致（null = 免疫）`);
      assert.equal(frame.states.length, m.damageStates.length, `${key} 有效破损档位数不符`);
      frame.states.forEach((state: { level: number; label: string; frame: { x: number; y: number; w: number; h: number } }, idx: number) => {
        assert.equal(state.level, m.damageStates[idx].level);
        assert.equal(state.label, m.damageStates[idx].label);
        assert.deepEqual(state.frame, wallAtlasFrame(col, state.level));
      });
      const png = readPngHeader(path.join(dir, wallTileFileName(key)));
      assert.deepEqual([png.width, png.height, png.colorType], [256, 256, 6]);
    });
  });
});
