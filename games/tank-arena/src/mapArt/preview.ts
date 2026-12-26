import './preview.css';
import { MAP_CATALOG, buildMapByBiome } from '../maps';
import {
  type BiomeId,
  getBiomePalette,
  getTerrainSpec,
  getWallSpec,
} from '../mapTerrain';
import {
  GROUND_ART_ORDER,
  TERRAIN_ART_ORDER,
  WALL_ART_ORDER,
  getGroundArt,
  getTerrainArt,
  getWallArt,
  renderGroundTileCanvas,
  renderTerrainTileCanvas,
  renderWallTileCanvas,
} from './index';
import {
  type AnimatedTexturedMapHandle,
  TEXTURED_GROUND_CELLS,
  TEXTURED_TILE_CELLS,
  startAnimatedTexturedMap,
} from './texturedMap';

/** 把单张可平铺贴图按 repeat×repeat 画进一张预览画布，直接验证四边无缝 */
function makeTiledCanvas(tile: HTMLCanvasElement, pixel: number, repeat = 2): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = pixel;
  c.height = pixel;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const step = pixel / repeat;
  for (let y = 0; y < repeat; y += 1) {
    for (let x = 0; x < repeat; x += 1) {
      ctx.drawImage(tile, x * step, y * step, step, step);
    }
  }
  return c;
}

function formatShots(n: number): string {
  return Number.isFinite(n) ? `${n} 发` : '免疫';
}

/* ───────────────────────── ① 主题地面贴图 ───────────────────────── */

const groundGrid = document.getElementById('ground-grid');
if (!groundGrid) throw new Error('缺少 #ground-grid');

for (const biome of GROUND_ART_ORDER) {
  const m = getGroundArt(biome);
  const palette = getBiomePalette(biome);
  const card = document.createElement('article');
  card.className = 'mal-card ground-card';
  card.style.setProperty('--c', m.accentColor);
  card.dataset.ground = biome;

  const head = document.createElement('div');
  head.className = 'mal-card-head';
  head.innerHTML = `<h4>${m.name}</h4><span class="mal-tag">${biome}</span>`;
  card.append(head);

  const stage = document.createElement('div');
  stage.className = 'mal-stage';
  stage.append(makeTiledCanvas(renderGroundTileCanvas(biome, 256), 256, 2));
  card.append(stage);

  const meta = document.createElement('div');
  meta.className = 'mal-meta';
  meta.innerHTML = `
    <div class="mal-chips">
      <span style="--s:${m.baseColor}"></span>
      <span style="--s:${m.altColor}"></span>
      <span style="--s:${m.accentColor}"></span>
      <code>${m.baseColor} / ${m.altColor}</code>
    </div>
    <p class="mal-note">${m.designNote}</p>
    <p class="mal-sub">基础屏幕视野 ${palette.baseVisionRadius} 格 · ${palette.visionNote}</p>
  `;
  card.append(meta);
  groundGrid.append(card);
}

/* ───────────────────────── ② 地形贴图 ───────────────────────── */

const terrainGrid = document.getElementById('terrain-grid');
if (!terrainGrid) throw new Error('缺少 #terrain-grid');

for (const key of TERRAIN_ART_ORDER) {
  const m = getTerrainArt(key);
  const spec = getTerrainSpec(m.terrainId);
  const card = document.createElement('article');
  card.className = 'mal-card terrain-card';
  card.style.setProperty('--c', m.accentColor);
  card.dataset.terrain = key;

  const head = document.createElement('div');
  head.className = 'mal-card-head';
  head.innerHTML = `<h4>${m.name}</h4><span class="mal-tag">${key}</span>`;
  card.append(head);

  const stage = document.createElement('div');
  stage.className = 'mal-stage';
  stage.append(makeTiledCanvas(renderTerrainTileCanvas(key, 256), 224, 2));
  card.append(stage);

  const meta = document.createElement('div');
  meta.className = 'mal-meta';
  const tags = m.tags
    .map((tag) => `<span class="${tag === '致命' ? 'is-danger' : ''}">${tag}</span>`)
    .join('');
  meta.innerHTML = `
    <div class="mal-tags">${tags}</div>
    <p class="mal-note">${m.designNote}</p>
    <p class="mal-sub">机制：${spec.summary}</p>
  `;
  card.append(meta);
  terrainGrid.append(card);
}

/* ───────────────────────── ③ 墙体材质贴图 ───────────────────────── */

const wallGrid = document.getElementById('wall-grid');
if (!wallGrid) throw new Error('缺少 #wall-grid');

for (const key of WALL_ART_ORDER) {
  const m = getWallArt(key);
  const spec = getWallSpec(m.wallId);
  if (!spec) continue;
  const card = document.createElement('article');
  card.className = 'mal-card wall-card';
  card.style.setProperty('--c', m.accentColor);
  card.dataset.wall = key;

  const head = document.createElement('div');
  head.className = 'mal-card-head';
  head.innerHTML = `<h4>${m.name}</h4><span class="mal-tag">${m.destructible ? '可摧毁' : '不可摧毁'} · ${key}</span>`;
  card.append(head);

  const states = document.createElement('div');
  states.className = 'wall-states';
  for (const state of m.damageStates) {
    const box = document.createElement('div');
    box.className = 'wall-state';
    const canvas = renderWallTileCanvas(key, state.level, 176);
    const label = document.createElement('small');
    label.innerHTML = `<b>${state.label}</b><span>裂纹 ${state.cracks} · 破口 ${state.missing}</span>`;
    box.append(canvas, label);
    states.append(box);
  }
  card.append(states);

  const stats = document.createElement('div');
  stats.className = 'wall-stats';
  stats.innerHTML = `
    <span>机枪 <b>${formatShots(spec.shotsToBreak.machineGun)}</b></span>
    <span>轻炮 <b>${formatShots(spec.shotsToBreak.lightCannon)}</b></span>
    <span>标准炮 <b>${formatShots(spec.shotsToBreak.standardCannon)}</b></span>
    <span>重炮 <b>${formatShots(spec.shotsToBreak.heavyCannon)}</b></span>
  `;
  card.append(stats);

  const note = document.createElement('p');
  note.className = 'mal-note';
  note.textContent = m.designNote;
  card.append(note);

  wallGrid.append(card);
}

/* ───────────────────────── ④ 贴图应用示例（真实地图中心切片） ───────────────────────── */

const SAMPLE_VIEW_CELLS = 120;
let sampleAnim: AnimatedTexturedMapHandle | null = null;

function renderSample(biome: BiomeId): void {
  const canvas = document.getElementById('sample-canvas') as HTMLCanvasElement | null;
  const hint = document.getElementById('sample-hint');
  if (!canvas) return;
  const map = buildMapByBiome(biome);
  const viewW = SAMPLE_VIEW_CELLS;
  const viewH = viewW * (canvas.height / canvas.width);
  if (sampleAnim) {
    sampleAnim.stop();
    sampleAnim = null;
  }
  sampleAnim = startAnimatedTexturedMap(canvas, map, {
    view: { x0: map.width / 2 - viewW / 2, y0: map.height / 2 - viewH / 2, w: viewW, h: viewH },
    tileCells: TEXTURED_TILE_CELLS,
    groundCells: TEXTURED_GROUND_CELLS,
    border: false,
    spawns: false,
    frame: true,
  });

  if (hint) {
    hint.textContent = `当前示例：${map.name} 中心 ${viewW.toFixed(0)} × ${viewH.toFixed(1)} 格切片（实时动画）；地面贴图按 ${TEXTURED_GROUND_CELLS} 格 / 张、地形贴图按 ${TEXTURED_TILE_CELLS} 格 / 张无缝平铺并羽化边缘；河流 / 岩浆贴图沿流向滚动，岩浆会周期性鼓起熔泡并喷发（闪光 + 冲击环 + 熔滴火星）；墙体按墙厚对齐整数行纹样并沿墙链连续延展。`;
  }
}

const sampleBar = document.getElementById('sample-biome');
if (sampleBar) {
  for (const meta of MAP_CATALOG) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.biome = meta.biome;
    btn.textContent = `${meta.name} · ${meta.subtitle}`;
    btn.addEventListener('click', () => {
      for (const b of sampleBar.querySelectorAll('button')) b.classList.toggle('active', b === btn);
      renderSample(meta.biome);
    });
    sampleBar.append(btn);
  }
  sampleBar.querySelector('button')?.classList.add('active');
  renderSample(MAP_CATALOG[0].biome);
}

document.body.dataset.mapArtReady = '1';
