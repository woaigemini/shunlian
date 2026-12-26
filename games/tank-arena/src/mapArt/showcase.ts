import './showcase.css';
import { MAP_CATALOG, buildMapByBiome, getMapMeta } from '../maps';
import {
  type BiomeId,
  TERRAIN_SPECS,
  WALL_SPECS,
  getBiomePalette,
  getTerrainLabel,
  getWallLabel,
  getWallSpec,
} from '../mapTerrain';
import type { MapState } from '../mapModel';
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
  renderMapToCanvas,
  renderWallShowcaseCanvas,
  startAnimatedTexturedMap,
} from './texturedMap';

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatShots(n: number): string {
  return Number.isFinite(n) ? `${n} 发` : '免疫';
}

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

/* ───────────────────────── 地图缓存与状态 ───────────────────────── */

const mapCache = new Map<BiomeId, MapState>();
function getMap(biome: BiomeId): MapState {
  let map = mapCache.get(biome);
  if (!map) {
    map = buildMapByBiome(biome);
    mapCache.set(biome, map);
  }
  return map;
}

const state: { biome: BiomeId; showLandmarks: boolean; showSpawns: boolean } = {
  biome: MAP_CATALOG[0].biome,
  showLandmarks: false,
  showSpawns: true,
};

const mapCanvas = document.getElementById('map-canvas') as HTMLCanvasElement | null;
const mapTabs = document.getElementById('map-tabs');
const mapThumbs = document.getElementById('map-thumbs');
const mapInfo = document.getElementById('map-info');
const mapMeta = document.getElementById('map-meta');
const chkLandmarks = document.getElementById('chk-landmarks') as HTMLInputElement | null;
const chkSpawns = document.getElementById('chk-spawns') as HTMLInputElement | null;

/* ───────────────────────── 主视图：贴图化整图 ───────────────────────── */

function renderInfo(map: MapState): void {
  if (!mapInfo) return;
  const biome = map.biome;
  const meta = getMapMeta(biome);
  const palette = getBiomePalette(biome);
  const terrainIds = new Set(map.terrains.map((t) => t.terrainId));
  const wallIds = new Set(map.walls.map((w) => w.wallId));

  const terrainChips = TERRAIN_SPECS.filter((t) => terrainIds.has(t.id))
    .map((t) => {
      const color = t.key === 'ground' ? getGroundArt(biome).baseColor : getTerrainArt(t.key).baseColor;
      return `<span class="ms-info-chip"><i style="--s:${color}"></i>${escapeHtml(getTerrainLabel(biome, t.id))}</span>`;
    })
    .join('');

  const wallChips = WALL_SPECS.filter((w) => wallIds.has(w.id))
    .map((w) => {
      const art = getWallArt(w.key);
      return `<span class="ms-info-chip"><i style="--s:${art.baseColor}"></i>${escapeHtml(getWallLabel(biome, w.id))}<em>${w.destructible ? '可拆' : '不灭'}</em></span>`;
    })
    .join('');

  const landmarkRows = map.landmarks
    .map((lm) => {
      const tag = lm.kind === 'landmark' ? '地标' : lm.kind === 'building-group' ? '建筑组' : '区域';
      const color = lm.kind === 'landmark' ? '#fbbf24' : lm.kind === 'building-group' ? '#38bdf8' : '#a78bfa';
      return `<div class="ms-info-lm-row"><span class="ms-info-lm-tag" style="background:${color}">${tag}</span><b>${escapeHtml(lm.name)}</b> — ${escapeHtml(lm.note)}</div>`;
    })
    .join('');

  const accent = palette.neonGlow ? '#7dd3fc' : palette.accentColor;
  mapInfo.innerHTML = `
    <span class="ms-info-badge" style="background:${palette.accentColor}22;color:${accent}">${escapeHtml(palette.name)}主题</span>
    <h4 class="ms-info-title">${escapeHtml(map.name)}</h4>
    <p class="ms-info-sub">${escapeHtml(meta.name)} · ${escapeHtml(meta.subtitle)}</p>
    <p class="ms-info-tagline">${escapeHtml(meta.tagline)}</p>
    <ul class="ms-info-list">${meta.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>
    <p class="ms-info-tagline"><b>推荐搭配：</b>${escapeHtml(meta.recommended)}</p>
    <p class="ms-info-block-title">屏幕视野</p>
    <p class="ms-info-tagline">${escapeHtml(palette.visionNote)}</p>
    <p class="ms-info-block-title">本图地形（${terrainChips ? TERRAIN_SPECS.filter((t) => terrainIds.has(t.id)).length : 0} 种）</p>
    <div class="ms-info-chips">${terrainChips}</div>
    <p class="ms-info-block-title">本图墙体（${WALL_SPECS.filter((w) => wallIds.has(w.id)).length} 种）</p>
    <div class="ms-info-chips">${wallChips}</div>
    <p class="ms-info-block-title">地标与建筑组（${map.landmarks.length}）</p>
    <div class="ms-info-lm">${landmarkRows}</div>
    <p class="ms-info-src">地图数据：src/maps/${biome}.ts · maps/${biome}.json（原地图设计未改动，仅换用贴图渲染）</p>
  `;
}

let mainAnim: AnimatedTexturedMapHandle | null = null;

function renderMain(): void {
  if (!mapCanvas) return;
  const map = getMap(state.biome);
  const width = 2200;
  const height = Math.round((width * map.height) / map.width);
  mapCanvas.width = width;
  mapCanvas.height = height;
  if (mainAnim) {
    mainAnim.stop();
    mainAnim = null;
  }
  mainAnim = startAnimatedTexturedMap(mapCanvas, map, {
    tileCells: TEXTURED_TILE_CELLS,
    groundCells: TEXTURED_GROUND_CELLS,
    border: true,
    spawns: state.showSpawns,
    landmarks: state.showLandmarks,
    wallShadow: true,
  });
  renderInfo(map);
  if (mapMeta) {
    mapMeta.textContent = `${map.width} × ${map.height} 格 · 地形 ${map.terrains.length} · 墙体 ${map.walls.length} · 地标 ${map.landmarks.length} · 贴图 地面 ${TEXTURED_GROUND_CELLS} 格/张 · 地形 ${TEXTURED_TILE_CELLS} 格/张 · 河流 / 岩浆动态流动 · 岩浆喷发`;
  }
}

function selectMap(biome: BiomeId, scroll = false): void {
  state.biome = biome;
  for (const btn of document.querySelectorAll<HTMLElement>('[data-map-select]')) {
    btn.classList.toggle('active', btn.dataset.mapSelect === biome);
  }
  renderMain();
  if (scroll) {
    document.getElementById('map-viewer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* ───────────────────────── 地图切换标签 / 七图缩略总览 ───────────────────────── */

if (mapTabs) {
  for (const meta of MAP_CATALOG) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.mapSelect = meta.biome;
    btn.textContent = `${meta.name} · ${meta.subtitle}`;
    btn.addEventListener('click', () => selectMap(meta.biome));
    mapTabs.append(btn);
  }
}

if (mapThumbs) {
  for (const meta of MAP_CATALOG) {
    const map = getMap(meta.biome);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ms-thumb';
    btn.dataset.mapSelect = meta.biome;
    const canvas = renderMapToCanvas(map, {
      width: 600,
      tileCells: TEXTURED_TILE_CELLS,
      border: true,
      spawns: false,
      wallShadow: true,
    });
    const cap = document.createElement('div');
    cap.className = 'ms-thumb-cap';
    cap.innerHTML = `<b>${escapeHtml(meta.name)} · ${escapeHtml(meta.subtitle)}</b><span>${map.width}×${map.height}</span>`;
    btn.append(canvas, cap);
    btn.addEventListener('click', () => selectMap(meta.biome, true));
    mapThumbs.append(btn);
  }
}

chkLandmarks?.addEventListener('change', () => {
  state.showLandmarks = chkLandmarks.checked;
  renderMain();
});
chkSpawns?.addEventListener('change', () => {
  state.showSpawns = chkSpawns.checked;
  renderMain();
});

/* ───────────────────────── ② 墙体材质设计 ───────────────────────── */

const wallGrid = document.getElementById('wall-grid');
if (wallGrid) {
  for (const key of WALL_ART_ORDER) {
    const m = getWallArt(key);
    const spec = getWallSpec(m.wallId);
    if (!spec) continue;
    const card = document.createElement('article');
    card.className = 'ms-card';
    card.style.setProperty('--c', m.accentColor);
    card.dataset.wall = key;

    const head = document.createElement('div');
    head.className = 'ms-card-head';
    head.innerHTML = `<h4>${escapeHtml(m.name)}</h4><span class="ms-tag">${m.destructible ? '可摧毁' : '不可摧毁'} · ${key}</span>`;
    card.append(head);

    const stage = document.createElement('div');
    stage.className = 'ms-stage';
    stage.append(renderWallShowcaseCanvas(key, 0, 560, 170));
    card.append(stage);

    const states = document.createElement('div');
    states.className = 'ms-wall-states';
    for (const st of m.damageStates) {
      const box = document.createElement('div');
      box.className = 'ms-wall-state';
      const c = renderWallTileCanvas(key, st.level, 176);
      const label = document.createElement('small');
      label.innerHTML = `<b>${st.label}</b><span>裂纹 ${st.cracks} · 破口 ${st.missing}</span>`;
      box.append(c, label);
      states.append(box);
    }
    card.append(states);

    const stats = document.createElement('div');
    stats.className = 'ms-wall-stats';
    stats.innerHTML = `
      <span>机枪 <b>${formatShots(spec.shotsToBreak.machineGun)}</b></span>
      <span>轻炮 <b>${formatShots(spec.shotsToBreak.lightCannon)}</b></span>
      <span>标准炮 <b>${formatShots(spec.shotsToBreak.standardCannon)}</b></span>
      <span>重炮 <b>${formatShots(spec.shotsToBreak.heavyCannon)}</b></span>
    `;
    card.append(stats);

    const note = document.createElement('p');
    note.className = 'ms-note';
    note.textContent = `${m.designNote} 机制：${spec.summary}`;
    card.append(note);

    wallGrid.append(card);
  }
}

/* ───────────────────────── ③ 主题地面与地形贴图库 ───────────────────────── */

const groundGrid = document.getElementById('ground-grid');
if (groundGrid) {
  for (const biome of GROUND_ART_ORDER) {
    const m = getGroundArt(biome);
    const card = document.createElement('article');
    card.className = 'ms-tile-card';
    card.style.setProperty('--c', m.accentColor);
    card.dataset.ground = biome;
    const head = document.createElement('div');
    head.className = 'ms-tile-head';
    head.innerHTML = `<b>${escapeHtml(m.name)}</b><span>${biome}</span>`;
    card.append(head);
    card.append(makeTiledCanvas(renderGroundTileCanvas(biome, 256), 220, 2));
    const note = document.createElement('p');
    note.className = 'ms-tile-note';
    note.textContent = m.designNote;
    card.append(note);
    groundGrid.append(card);
  }
}

const terrainGrid = document.getElementById('terrain-grid');
if (terrainGrid) {
  for (const key of TERRAIN_ART_ORDER) {
    const m = getTerrainArt(key);
    const card = document.createElement('article');
    card.className = 'ms-tile-card';
    card.style.setProperty('--c', m.accentColor);
    card.dataset.terrain = key;
    const head = document.createElement('div');
    head.className = 'ms-tile-head';
    head.innerHTML = `<b>${escapeHtml(m.name)}</b><span>${key}</span>`;
    card.append(head);
    card.append(makeTiledCanvas(renderTerrainTileCanvas(key, 256), 200, 2));
    const tags = document.createElement('div');
    tags.className = 'ms-tile-tags';
    tags.innerHTML = m.tags
      .map((tag) => `<span class="${tag === '致命' ? 'is-danger' : ''}">${escapeHtml(tag)}</span>`)
      .join('');
    card.append(tags);
    const note = document.createElement('p');
    note.className = 'ms-tile-note';
    note.textContent = m.designNote;
    card.append(note);
    terrainGrid.append(card);
  }
}

/* ───────────────────────── 启动 ───────────────────────── */

selectMap(MAP_CATALOG[0].biome);
document.body.dataset.showcaseReady = '1';
