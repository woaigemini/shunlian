import './preview.css';
import { resolveBasePlacements, withBaseWalls } from '../base';
import { MinimapRadar } from '../game/minimap';
import { buildMapByBiome } from '../maps';
import {
  MINIMAP_ART_GEOMETRY,
  MINIMAP_ART_MASTER,
  MINIMAP_ART_PALETTE,
  MINIMAP_ART_TEXTURE_SCALE,
  MINIMAP_ART_TEXTURE_SIZE,
  MINIMAP_ATLAS,
  MINIMAP_RUNTIME_ICON_SIZES,
  MINIMAP_SPRITE_FRAMES,
  MINIMAP_SWEEP_ART,
  renderMinimapSpriteCanvas,
  renderMinimapSweepCanvas,
} from './index';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

/* ───────────────────────── ① 实战雷达模拟 ───────────────────────── */

const liveCanvas = $<HTMLCanvasElement>('radar-live');
const telemetry = $<HTMLParagraphElement>('radar-telemetry');
const liveRadar = new MinimapRadar(liveCanvas, { maxWidth: 560, maxHeight: 380, iconScale: 1.6 });

const rawMap = buildMapByBiome('desert');
const placements = resolveBasePlacements(rawMap);
// 与整合版同口径：有效地图 = 原地图 + 双方基地城墙体（ownerSide 着色）
const map = withBaseWalls(rawMap, placements);
const viewW = 42;
const viewH = 25;
const camera = {
  x: Math.min(Math.max(placements.player.center.x - viewW * 0.42, 0), Math.max(0, map.width - viewW)),
  y: Math.min(Math.max(placements.player.center.y - viewH * 0.52, 0), Math.max(0, map.height - viewH)),
  width: viewW,
  height: viewH,
};
const playerSpawn = placements.player.spawn;
liveRadar.setMap(map);
liveRadar.setViewport(viewW, viewH);

let lastTime = performance.now();
let telemetryAccum = 0;
let elapsed = 0;

function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  elapsed += dt;

  // 演示用敌方目标：在视野内缓慢游走，便于观察回波触发
  const enemyX = camera.x + viewW * 0.72 + Math.sin(elapsed * 0.6) * 1.8;
  const enemyY = camera.y + viewH * 0.34 + Math.cos(elapsed * 0.8) * 1.4;
  const enemyAngle = Math.atan2(playerSpawn.y - enemyY, playerSpawn.x - enemyX);

  liveRadar.update(dt, {
    player: {
      x: playerSpawn.x,
      y: playerSpawn.y,
      hullAngle: 0.18,
      turretAngle: 0.3 + Math.sin(elapsed * 0.8) * 0.85,
      alive: true,
    },
    enemy: { x: enemyX, y: enemyY, hullAngle: enemyAngle, alive: true },
    playerBase: {
      x: placements.player.center.x,
      y: placements.player.center.y,
      hpRatio: 0.82 + Math.sin(elapsed * 0.7) * 0.08,
      alive: true,
    },
    // 敌方基地在视野外：小地图不显示
    enemyBase: {
      x: placements.enemy.center.x,
      y: placements.enemy.center.y,
      hpRatio: 1,
      alive: true,
    },
    camera,
  });

  telemetryAccum += dt;
  if (telemetryAccum >= 0.1) {
    telemetryAccum = 0;
    const layout = liveRadar.getLayout();
    const deg = ((((liveRadar.sweepAngle * 180) / Math.PI) % 360) + 360) % 360;
    telemetry.textContent = `SWEEP ${deg.toFixed(0).padStart(3, ' ')}° · 视野 ${viewW}×${viewH} 格 · ${layout.scale.toFixed(1)} px/格 · 网格 ${layout.gridStep} 格 · 画布 ${Math.round(layout.width)}×${Math.round(layout.height)}`;
  }

  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

/* ───────────────────────── ② 贴图总览 ───────────────────────── */

const spriteGrid = $<HTMLElement>('sprite-grid');

function makeCard(
  title: string,
  tag: string,
  canvas: HTMLCanvasElement,
  metaLines: string[],
  note: string,
): HTMLElement {
  const card = document.createElement('article');
  card.className = 'ma-card';

  const head = document.createElement('div');
  head.className = 'ma-card-head';
  const h4 = document.createElement('h4');
  h4.textContent = title;
  const tagEl = document.createElement('span');
  tagEl.className = 'ma-tag';
  tagEl.textContent = tag;
  head.append(h4, tagEl);
  card.append(head);

  const stage = document.createElement('div');
  stage.className = 'ma-stage';
  stage.append(canvas);
  card.append(stage);

  const meta = document.createElement('div');
  meta.className = 'ma-meta';
  for (const line of metaLines) {
    const code = document.createElement('code');
    code.textContent = line;
    meta.append(code);
  }
  const p = document.createElement('p');
  p.textContent = note;
  meta.append(p);
  card.append(meta);

  return card;
}

/** 2×2 平铺验证网格块四边无缝 */
function makeTiledCanvas(tile: HTMLCanvasElement, repeat = 2, pixel = 192): HTMLCanvasElement {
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

// 扫描扇面（512×512）
const sweepCanvas = renderMinimapSweepCanvas(MINIMAP_SWEEP_ART.size);
sweepCanvas.style.width = '148px';
sweepCanvas.style.height = '148px';
spriteGrid.append(
  makeCard(
    '扫描扇面',
    '512 × 512',
    sweepCanvas,
    [
      `${MINIMAP_SWEEP_ART.file} · ${MINIMAP_SWEEP_ART.size} × ${MINIMAP_SWEEP_ART.size}`,
      `有效半径 ${MINIMAP_SWEEP_ART.effectiveRadius} px · 余晖张角 ${MINIMAP_SWEEP_ART.trailSpan} rad · ${MINIMAP_SWEEP_ART.slices} 切片`,
    ],
    MINIMAP_SWEEP_ART.facing,
  ),
);

for (const frame of MINIMAP_SPRITE_FRAMES) {
  const isGrid = frame.key === 'grid';
  const rendered = renderMinimapSpriteCanvas(frame.key, MINIMAP_ART_TEXTURE_SIZE);
  let display: HTMLCanvasElement;
  if (isGrid) {
    display = makeTiledCanvas(rendered, 2, 192);
    display.style.width = '144px';
    display.style.height = '144px';
  } else {
    display = rendered;
    display.style.width = '132px';
    display.style.height = '132px';
  }
  spriteGrid.append(
    makeCard(
      frame.label,
      frame.key,
      display,
      [
        `${frame.file} · ${frame.textureSize} × ${frame.textureSize}`,
        `母版 ${MINIMAP_ART_MASTER} · 锚点 (${frame.anchor.x}, ${frame.anchor.y}) · 图集 [${frame.atlas.col}, ${frame.atlas.row}]`,
      ],
      frame.note,
    ),
  );
}

/* ───────────────────────── ③ 配色与规格 ───────────────────────── */

const paletteList = $<HTMLElement>('palette-list');
for (const [name, hex] of Object.entries(MINIMAP_ART_PALETTE)) {
  const item = document.createElement('div');
  item.className = 'ma-swatch';
  const chip = document.createElement('i');
  chip.style.setProperty('--c', hex);
  const label = document.createElement('span');
  label.textContent = name;
  const code = document.createElement('code');
  code.textContent = hex;
  item.append(chip, label, code);
  paletteList.append(item);
}

const specList = $<HTMLElement>('spec-list');
const specRows: Array<[string, string]> = [
  ['精灵母版', `${MINIMAP_ART_MASTER} × ${MINIMAP_ART_MASTER} px · 居中锚点 (64, 64) · 角标 / 网格锚点 (0, 0)`],
  ['烘焙输出', `${MINIMAP_ART_TEXTURE_SIZE} × ${MINIMAP_ART_TEXTURE_SIZE} px @${MINIMAP_ART_TEXTURE_SCALE}× · RGBA PNG`],
  ['图集', `${MINIMAP_ATLAS.file} · ${MINIMAP_ATLAS.width} × ${MINIMAP_ATLAS.height} px（${MINIMAP_ATLAS.cols} × ${MINIMAP_ATLAS.rows} 帧 × ${MINIMAP_ATLAS.frameSize}）`],
  ['扫描扇面', `${MINIMAP_SWEEP_ART.size} × ${MINIMAP_SWEEP_ART.size} px · 有效半径 ${MINIMAP_SWEEP_ART.effectiveRadius} px · 张角 ${MINIMAP_SWEEP_ART.trailSpan} rad`],
  ['网格平铺块', `${MINIMAP_ART_GEOMETRY.gridTile} × ${MINIMAP_ART_GEOMETRY.gridTile} px 无缝平铺 · 边线 ${MINIMAP_ART_GEOMETRY.gridLineWidth} px · 节点 ${MINIMAP_ART_GEOMETRY.gridNodeSize} px`],
  ['运行时图标', `我方 ${MINIMAP_RUNTIME_ICON_SIZES.player} px · 敌方 ${MINIMAP_RUNTIME_ICON_SIZES.enemy} px · 基地 ${MINIMAP_RUNTIME_ICON_SIZES.base} px · 准星 ${MINIMAP_RUNTIME_ICON_SIZES.reticle} px`],
  ['回波扩散环', `半径 ${MINIMAP_RUNTIME_ICON_SIZES.pingStartRadius} → ${MINIMAP_RUNTIME_ICON_SIZES.pingEndRadius} px · 母版环半径 ${MINIMAP_ART_GEOMETRY.pingRadius} px`],
  ['阵营识别色', '我方 #38BDF8 · 敌方 #FB7185（与基地美术 / HUD 同源）'],
  ['烘焙命令', 'npm run bake:minimap-art'],
  ['产物目录', 'public/assets/minimap/'],
];
for (const [key, value] of specRows) {
  const dt = document.createElement('dt');
  dt.textContent = key;
  const dd = document.createElement('dd');
  dd.textContent = value;
  specList.append(dt, dd);
}
