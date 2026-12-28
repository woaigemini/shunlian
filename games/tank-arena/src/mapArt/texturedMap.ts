/**
 * 贴图化地图渲染器（预览页 / 展示页共用）
 *
 * 读取原样不动的地图数据（src/maps/*.ts → MapState），用 mapArt 的 256×256 无缝贴图渲染。
 * 贴图贴合实际视觉的关键规则：
 * 1. 墙体：按材质纹样的「视觉行高」与墙厚反推整数行并等比缩放，墙厚方向恰好铺满整数行（不出现被切半的砖/沙袋/木板）；
 *    胶囊墙段先按端点连通性合并成连续墙链，纹理沿墙走向逐段连续延展（转角处行向一致、无接缝、无重复描边）；
 *    矩形墙体 / 圆形立柱在局部坐标系内对齐旋转角铺贴；整链只画一次外描边与机制识别线。
 * 2. 桥梁（rect）：在桥体局部坐标系内铺木板，木板条垂直于行进方向，两侧加护栏木梁与立柱；
 * 3. 道路：沥青贴图各向同性，行车中线虚线沿道路中心线绘制（环形路沿中径绘制）；
 * 4. 河流 / 岩浆：沿用原版视觉语言的暗色河岸 + 沿中心线的流光虚线（封闭水域为亮色危险边线）；
 * 5. 树林 / 灌木：林下地被 + 完整树冠 / 叶团散布（圆冠不被边界裁切，不穿模）；
 * 6. 其余软地形（松沙 / 泥沼 / 冰面 / 深雪 / 草丛 / 瓦砾 / 地面）以材质色差自然过渡，不加强硬描边。
 *
 * 本模块只做“渲染”，不修改任何地图几何、地形、墙体或出生点数据。
 */

import {
  type BiomeId,
  T_BRIDGE,
  T_GRASS,
  T_GROUND,
  T_ICE,
  T_LAVA,
  T_MUD,
  T_RIVER,
  T_ROAD,
  T_RUBBLE,
  T_SAND,
  T_SHRUB,
  T_SNOW,
  T_TREES,
  getBiomePalette,
  getTerrainSpec,
  getWallSpec,
} from '../mapTerrain';
import {
  type MapState,
  type MapWall,
  type Point,
  type TerrainShape,
  BORDER_THICKNESS,
  getTerrainAtPoint,
  isPointInWall,
  sampleOpenSpline,
} from '../mapModel';
import { MAP_ART_TILE_SIZE, type WallArtModel, getGroundArt, getTerrainArt, getWallArt } from './mapArtModel';
import { applyEdgeFeather } from './mapBackdrop';
import {
  hash01,
  mixHex,
  renderGroundTileCanvas,
  renderTerrainTileCanvas,
  renderWallTileCanvas,
  rgba,
} from './mapArtTexture';
import {
  interiorScatterPoints,
  traceClosedTerrainPath,
  traceRibbonPath,
  withAlpha,
} from '../mapRenderer';

const TAU = Math.PI * 2;

/** 地形贴图在世界坐标中覆盖的格数（默认 5 格） */
export const TEXTURED_TILE_CELLS = 5;
/** 主题地面贴图覆盖的格数（默认 7 格：图案单元更大，避免大图上看出一格一格的重复底纹） */
export const TEXTURED_GROUND_CELLS = 7;

/* ───────────────────────── 贴图画布缓存 ───────────────────────── */

const groundTileCache = new Map<BiomeId, HTMLCanvasElement>();
export function getGroundTile(biome: BiomeId): HTMLCanvasElement {
  let tile = groundTileCache.get(biome);
  if (!tile) {
    tile = renderGroundTileCanvas(biome, MAP_ART_TILE_SIZE);
    groundTileCache.set(biome, tile);
  }
  return tile;
}

const terrainTileCache = new Map<string, HTMLCanvasElement>();
export function getTerrainTile(key: string): HTMLCanvasElement {
  let tile = terrainTileCache.get(key);
  if (!tile) {
    tile = renderTerrainTileCanvas(key, MAP_ART_TILE_SIZE);
    terrainTileCache.set(key, tile);
  }
  return tile;
}

const wallTileCache = new Map<string, HTMLCanvasElement>();
export function getWallTile(key: string, damage: 0 | 1 | 2 = 0): HTMLCanvasElement {
  const cacheKey = `${key}:${damage}`;
  let tile = wallTileCache.get(cacheKey);
  if (!tile) {
    tile = renderWallTileCanvas(key, damage, MAP_ART_TILE_SIZE);
    wallTileCache.set(cacheKey, tile);
  }
  return tile;
}

/* ───────────────────────── 图案矩阵工具 ───────────────────────── */

/** 以 2D 仿射矩阵 [a b c d e f] 创建平铺图案：x' = a·px + c·py + e，y' = b·px + d·py + f */
function createPatternMatrix(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
  f: number,
): CanvasPattern | null {
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return null;
  pattern.setTransform(new DOMMatrix([a, b, c, d, e, f]));
  return pattern;
}

/** 在世界格用户坐标下创建平铺图案：每张 256 贴图覆盖 worldCellsPerTile 格 */
export function makeWorldPattern(
  ctx: CanvasRenderingContext2D,
  tile: HTMLCanvasElement,
  worldCellsPerTile: number,
): CanvasPattern | null {
  const scale = worldCellsPerTile / MAP_ART_TILE_SIZE;
  return createPatternMatrix(ctx, tile, scale, 0, 0, scale, 0, 0);
}

function stringSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ───────────────────────── 可见性裁剪 ───────────────────────── */

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function terrainBounds(t: TerrainShape): Bounds {
  if (t.kind === 'ellipse') return { x0: t.cx - t.rx, y0: t.cy - t.ry, x1: t.cx + t.rx, y1: t.cy + t.ry };
  if (t.kind === 'ring') return { x0: t.cx - t.rxOuter, y0: t.cy - t.ryOuter, x1: t.cx + t.rxOuter, y1: t.cy + t.ryOuter };
  if (t.kind === 'rect') {
    const r = Math.hypot(t.w, t.h) / 2;
    const cx = t.x + t.w / 2;
    const cy = t.y + t.h / 2;
    return { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of t.points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const pad = t.kind === 'path' ? t.width / 2 : 0;
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

function wallBounds(w: MapWall): Bounds {
  if (w.shape === 'capsule') {
    const r = w.thickness / 2;
    return {
      x0: Math.min(w.x1, w.x2) - r,
      y0: Math.min(w.y1, w.y2) - r,
      x1: Math.max(w.x1, w.x2) + r,
      y1: Math.max(w.y1, w.y2) + r,
    };
  }
  if (w.shape === 'circle') return { x0: w.x - w.radius, y0: w.y - w.radius, x1: w.x + w.radius, y1: w.y + w.radius };
  const r = Math.hypot(w.w, w.h) / 2;
  const cx = w.x + w.w / 2;
  const cy = w.y + w.h / 2;
  return { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r };
}

function intersectsView(b: Bounds, vx0: number, vy0: number, vx1: number, vy1: number): boolean {
  return b.x1 >= vx0 && b.x0 <= vx1 && b.y1 >= vy0 && b.y0 <= vy1;
}

/* ───────────────────────── 地形贴图绘制 ───────────────────────── */

/* ───────────────────────── 柔和边缘（色块自然衔接） ───────────────────────── */

/** 以高斯模糊滤镜绘制，使形状边缘产生柔和的透明过渡，与下层材质自然融合 */
function withBlur(ctx: CanvasRenderingContext2D, blurPx: number, draw: () => void): void {
  if (blurPx <= 0.35) {
    draw();
    return;
  }
  ctx.save();
  ctx.filter = `blur(${blurPx.toFixed(2)}px)`;
  draw();
  ctx.restore();
}

/**
 * 各软地形边界只做极轻微抗锯齿柔化（约 0.1–0.2 格），保持纹样清晰到边缘；
 * 真正的“自然衔接”由各材质自身的细描边（同材质明暗色）完成，既不发糊又能一眼看清是什么地形。
 */
function softFeatherCells(terrainId: number): number {
  switch (terrainId) {
    case T_GROUND:
      return 0.1;
    case T_SAND:
      return 0.22;
    case T_MUD:
      return 0.18;
    case T_RUBBLE:
      return 0.16;
    case T_ICE:
      return 0.12;
    case T_SNOW:
      return 0.22;
    case T_GRASS:
      return 0.16;
    default:
      return 0.14;
  }
}

/** 软地形边缘细描边：取材质自身的深/浅识别色，清晰界定色块但不生硬 */
function terrainRimStyle(
  terrainId: number,
  model: { baseColor: string; accentColor: string; edgeColor?: string },
): { color: string; width: number } {
  const edge = model.edgeColor ?? model.accentColor;
  switch (terrainId) {
    case T_GROUND:
      return { color: withAlpha(mixHex(model.baseColor, '#000000', 0.35), 0.42), width: 0.2 };
    case T_SAND:
      return { color: withAlpha(edge, 0.55), width: 0.22 };
    case T_MUD:
      return { color: withAlpha(edge, 0.52), width: 0.22 };
    case T_RUBBLE:
      return { color: withAlpha(edge, 0.52), width: 0.2 };
    case T_ICE:
      return { color: withAlpha(model.accentColor, 0.75), width: 0.24 };
    case T_SNOW:
      return { color: withAlpha(model.accentColor, 0.52), width: 0.28 };
    case T_GRASS:
      return { color: withAlpha(edge, 0.5), width: 0.2 };
    default:
      return { color: withAlpha(edge, 0.45), width: 0.2 };
  }
}

/** 形状的最小半宽（用于限制小地块的羽化半径，避免整块被模糊掉） */
function shapeHalfExtent(t: TerrainShape): number {
  if (t.kind === 'path') return t.width / 2;
  const b = terrainBounds(t);
  return Math.max(0.6, Math.min(b.x1 - b.x0, b.y1 - b.y0) / 2);
}

/** 软地形：纹样清晰铺到边缘（仅极轻微柔化）+ 材质同色系细描边界定轮廓，一眼可辨且衔接自然 */
function drawPatternTerrain(
  ctx: CanvasRenderingContext2D,
  t: TerrainShape,
  biome: BiomeId,
  groundPattern: CanvasPattern | null,
  tileCells: number,
  k: number,
): void {
  const spec = getTerrainSpec(t.terrainId);
  const isGround = t.terrainId === T_GROUND;
  const art = isGround ? getGroundArt(biome) : getTerrainArt(spec.key);
  const pattern = isGround ? groundPattern : makeWorldPattern(ctx, getTerrainTile(spec.key), tileCells);
  const style: string | CanvasPattern = pattern ?? (isGround ? getBiomePalette(biome).groundColor : spec.color);
  const feather = Math.min(softFeatherCells(t.terrainId), shapeHalfExtent(t) * 0.4);
  const rim = terrainRimStyle(t.terrainId, art);

  if (t.kind === 'path') {
    // 带状软地形：先画一圈材质同色系细边（略宽于色带），再铺纹样
    withBlur(ctx, Math.min(0.16, t.width * 0.05) * k, () => {
      traceRibbonPath(ctx, t.points);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = rim.color;
      ctx.lineWidth = t.width + rim.width * 2;
      ctx.stroke();
      traceRibbonPath(ctx, t.points);
      ctx.strokeStyle = style;
      ctx.lineWidth = t.width;
      ctx.stroke();
    });
    return;
  }

  withBlur(ctx, feather * k, () => {
    traceClosedTerrainPath(ctx, t);
    ctx.fillStyle = style;
    ctx.fill('evenodd');
  });
  // 细描边：清晰界定地块轮廓（沿轮廓外侧很窄的一圈材质深/浅色）
  ctx.save();
  traceClosedTerrainPath(ctx, t);
  ctx.strokeStyle = rim.color;
  ctx.lineWidth = rim.width;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

/** 道路：各向同性沥青贴图 + 沿中心线的行车虚线（路肩柔和羽化，与地面自然衔接） */
function drawRoadTerrain(ctx: CanvasRenderingContext2D, t: TerrainShape, tileCells: number, k: number): void {
  const model = getTerrainArt('road');
  const pattern = makeWorldPattern(ctx, getTerrainTile('road'), tileCells);
  const style: string | CanvasPattern = pattern ?? model.baseColor;

  if (t.kind === 'path') {
    // 路缘：窄而清晰的一圈暗色路肩（只做极轻微柔化，轮廓清楚不发糊）
    withBlur(ctx, Math.min(0.2, t.width * 0.04) * k, () => {
      traceRibbonPath(ctx, t.points);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.52)';
      ctx.lineWidth = t.width + 0.9;
      ctx.stroke();
      // 沥青路面：贴图清晰铺到路边
      traceRibbonPath(ctx, t.points);
      ctx.strokeStyle = style;
      ctx.lineWidth = t.width;
      ctx.stroke();
    });
    // 中心虚线：沿平滑后的道路中心线（保持清晰）
    const center = sampleOpenSpline(t.points, 12);
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.52)';
    ctx.lineWidth = 0.28;
    ctx.setLineDash([1.7, 1.5]);
    ctx.lineCap = 'butt';
    ctx.beginPath();
    center.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.restore();
    return;
  }

  withBlur(ctx, Math.min(0.14, shapeHalfExtent(t) * 0.2) * k, () => {
    traceClosedTerrainPath(ctx, t);
    ctx.fillStyle = style;
    ctx.fill('evenodd');
  });
  // 环形 / 椭圆道路的清晰路缘
  ctx.save();
  traceClosedTerrainPath(ctx, t);
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.46)';
  ctx.lineWidth = 0.24;
  ctx.stroke();
  ctx.restore();
  // 环形道路：沿中径画行车虚线
  if (t.kind === 'ring') {
    const rot = ((t.rotationDeg ?? 0) * Math.PI) / 180;
    const rx = (t.rxOuter + t.rxInner) / 2;
    const ry = (t.ryOuter + t.ryInner) / 2;
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
    ctx.lineWidth = 0.28;
    ctx.setLineDash([1.7, 1.5]);
    ctx.beginPath();
    ctx.ellipse(t.cx, t.cy, rx, ry, rot, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }
}

/** 河流 / 岩浆：柔和岸线 + 贴图 + 沿中心线的流光虚线（延续原版危险色语言） */
function drawLethalTerrain(
  ctx: CanvasRenderingContext2D,
  t: TerrainShape,
  tileCells: number,
  k: number,
  mode: 'full' | 'bankOnly',
): void {
  const isLava = t.terrainId === T_LAVA;
  const model = getTerrainArt(isLava ? 'lava' : 'river');
  const pattern = makeWorldPattern(ctx, getTerrainTile(isLava ? 'lava' : 'river'), tileCells);
  const style: string | CanvasPattern = pattern ?? model.baseColor;

  if (t.kind === 'path') {
    // 河岸 / 熔岩岸：窄而清晰的暗色岸线（轻微柔化，水域轮廓清楚）
    withBlur(ctx, Math.min(0.22, t.width * 0.05) * k, () => {
      traceRibbonPath(ctx, t.points);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = rgba(model.edgeColor, isLava ? 0.66 : 0.68);
      ctx.lineWidth = t.width + 0.85;
      ctx.stroke();
    });
    if (mode === 'bankOnly') return;
    withBlur(ctx, Math.min(0.12, t.width * 0.03) * k, () => {
      traceRibbonPath(ctx, t.points);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = style;
      ctx.lineWidth = t.width;
      ctx.stroke();
    });
    // 中心流光虚线（静态帧；动画版由 overlay 重绘并流动）
    const center = sampleOpenSpline(t.points, 12);
    ctx.save();
    ctx.strokeStyle = isLava ? 'rgba(255, 230, 120, 0.6)' : 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = isLava ? 0.32 : 0.24;
    ctx.setLineDash(isLava ? [1.2, 3.0] : [1.8, 2.8]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    center.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 封闭水域：清晰暗色岸线（岩浆额外带金色亮边）
  withBlur(ctx, 0.18 * k, () => {
    traceClosedTerrainPath(ctx, t);
    ctx.strokeStyle = rgba(model.edgeColor, isLava ? 0.6 : 0.62);
    ctx.lineWidth = isLava ? 1.0 : 0.9;
    ctx.stroke();
  });
  if (isLava) {
    withBlur(ctx, 0.14 * k, () => {
      traceClosedTerrainPath(ctx, t);
      ctx.strokeStyle = 'rgba(255, 190, 11, 0.6)';
      ctx.lineWidth = 0.46;
      ctx.stroke();
    });
  }
  if (mode === 'bankOnly') return;
  withBlur(ctx, Math.min(0.12, shapeHalfExtent(t) * 0.12) * k, () => {
    traceClosedTerrainPath(ctx, t);
    ctx.fillStyle = style;
    ctx.fill('evenodd');
  });
  // 仅岩浆保留金色亮边（危险提示）；河流封闭水域不描亮边，避免同材质多形状叠放时出现内部拼接线
  if (isLava) {
    traceClosedTerrainPath(ctx, t);
    ctx.strokeStyle = 'rgba(255, 206, 64, 0.6)';
    ctx.lineWidth = 0.3;
    ctx.stroke();
  }
}

/** 树林 / 灌木：林下地被 + 完整树冠 / 叶团散布（圆冠不被边界裁切，地被边缘羽化融入地面） */
function drawVegetation(ctx: CanvasRenderingContext2D, t: TerrainShape, isShrub: boolean, k: number): void {
  if (t.kind === 'path') {
    // 带状绿化：直接用贴图色带铺底
    const key = isShrub ? 'shrub' : 'trees';
    const model = getTerrainArt(key);
    traceRibbonPath(ctx, t.points);
    ctx.strokeStyle = rgba(model.baseColor, 0.62);
    ctx.lineWidth = t.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    return;
  }
  const model = getTerrainArt(isShrub ? 'shrub' : 'trees');
  const seed = stringSeed(t.id);
  const spacing = isShrub ? 1.65 : 2.15;
  const pts = interiorScatterPoints(t, spacing, seed);

  ctx.save();
  // 林下地被：半透明材质底色 + 边缘羽化（与地面贴图自然融合，不出现生硬色块边界）
  withBlur(ctx, Math.min(isShrub ? 0.28 : 0.36, shapeHalfExtent(t) * 0.3) * k, () => {
    traceClosedTerrainPath(ctx, t);
    ctx.fillStyle = rgba(model.baseColor, isShrub ? 0.62 : 0.58);
    ctx.fill('evenodd');
  });
  // 林下地被细边：让林缘清晰可辨
  ctx.save();
  traceClosedTerrainPath(ctx, t);
  ctx.strokeStyle = rgba(model.edgeColor, isShrub ? 0.42 : 0.38);
  ctx.lineWidth = 0.2;
  ctx.stroke();
  ctx.restore();

  // 完整树冠 / 灌木叶团（按 y 排序，前后叠压自然）
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const h1 = hash01(i + 3, seed);
    const h2 = hash01(i + 17, seed + 5);
    const r = isShrub ? 0.72 + h1 * 0.62 : 1.15 + h1 * 0.92;
    const body = isShrub
      ? h2 > 0.5
        ? mixHex(model.baseColor, model.altColor, 0.25)
        : mixHex(model.altColor, '#35a04a', 0.55)
      : h2 > 0.5
        ? mixHex(model.baseColor, '#1c6035', 0.55)
        : mixHex(model.altColor, '#1c6035', 0.75);

    // 冠底柔和投影
    ctx.beginPath();
    ctx.arc(p.x + r * 0.1, p.y + r * 0.15, r, 0, TAU);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
    ctx.fill();

    // 冠体
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fillStyle = body;
    ctx.fill();
    ctx.lineWidth = isShrub ? 0.14 : 0.17;
    ctx.strokeStyle = rgba(model.edgeColor, isShrub ? 0.62 : 0.8);
    ctx.stroke();

    // 冠心暗部
    ctx.beginPath();
    ctx.arc(p.x + r * 0.14, p.y + r * 0.16, r * 0.56, 0, TAU);
    ctx.fillStyle = rgba(model.edgeColor, 0.32);
    ctx.fill();

    // 左上受光弧
    ctx.beginPath();
    ctx.arc(p.x - r * 0.1, p.y - r * 0.12, r * 0.66, Math.PI * 1.05, Math.PI * 1.85);
    ctx.strokeStyle = rgba(model.accentColor, isShrub ? 0.28 : 0.3);
    ctx.lineWidth = isShrub ? 0.18 : 0.22;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 叶点
    ctx.fillStyle = rgba(model.accentColor, 0.22);
    for (let k = 0; k < 3; k += 1) {
      const a = hash01(i * 7 + k, seed + 31) * TAU;
      const d = r * (0.25 + hash01(i * 5 + k, seed + 47) * 0.4);
      ctx.beginPath();
      ctx.arc(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, r * 0.11, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 桥梁（rect）：局部坐标系内铺木板（木板条垂直于行进方向）+ 两侧护栏木梁与立柱 + 柔和落影 */
function drawBridgeRect(ctx: CanvasRenderingContext2D, t: Extract<TerrainShape, { kind: 'rect' }>, k: number): void {
  const model = getTerrainArt('bridge');
  const hi = mixHex(model.baseColor, '#ffffff', 0.5);
  const L = t.w;
  const w = t.h;
  const cx = t.x + t.w / 2;
  const cy = t.y + t.h / 2;
  const rot = ((t.rotationDeg ?? 0) * Math.PI) / 180;
  const r = Math.min(t.radius ?? 0.5, w / 2, L / 2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);

  // 桥体柔和落影（压在河面 / 路面上，形成自然的桥下层次）
  withBlur(ctx, 0.6 * k, () => {
    ctx.beginPath();
    ctx.roundRect(-L / 2 + 0.4, -w / 2 + 0.55, L, w, r);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fill();
  });

  // 甲板区域裁剪
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-L / 2, -w / 2, L, w, r);
  ctx.clip();

  // 木板贴图：tile 的 y 轴（木板条排布方向）对齐桥长方向，木板条横跨桥宽
  const plankScale = 0.85 / 32; // 每块板宽约 0.85 格
  const pattern = createPatternMatrix(
    ctx,
    getTerrainTile('bridge'),
    0,
    -plankScale,
    plankScale,
    0,
    -L / 2,
    w / 2,
  );
  ctx.fillStyle = pattern ?? model.baseColor;
  ctx.fillRect(-L / 2, -w / 2, L, w);

  // 两侧护栏木梁
  const rail = Math.min(1.2, Math.max(0.6, w * 0.085));
  for (const side of [-1, 1]) {
    const ry = side < 0 ? -w / 2 : w / 2 - rail;
    const rg = ctx.createLinearGradient(0, ry, 0, ry + rail);
    rg.addColorStop(0, mixHex(model.altColor, '#000000', 0.3));
    rg.addColorStop(0.3, mixHex(model.baseColor, model.altColor, 0.35));
    rg.addColorStop(0.65, mixHex(model.altColor, '#000000', 0.14));
    rg.addColorStop(1, mixHex(model.edgeColor, '#000000', 0.2));
    ctx.fillStyle = rg;
    ctx.fillRect(-L / 2, ry, L, rail);
    // 护栏上缘受光
    ctx.fillStyle = rgba(hi, 0.42);
    ctx.fillRect(-L / 2, ry + 0.1, L, Math.max(0.12, rail * 0.14));
    // 护栏内侧暗边（压在甲板上形成层次）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    const innerY = side < 0 ? ry + rail : ry - 0.16;
    ctx.fillRect(-L / 2, innerY, L, 0.16);
    // 护栏立柱与铆钉
    const postStep = 3.2;
    for (let px = -L / 2 + 1.6; px < L / 2; px += postStep) {
      ctx.fillStyle = mixHex(model.altColor, '#000000', 0.34);
      ctx.fillRect(px - 0.26, ry - 0.04, 0.52, rail + 0.08);
      ctx.fillStyle = rgba(hi, 0.55);
      ctx.beginPath();
      ctx.arc(px, ry + rail * 0.5, 0.13, 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.restore();
}

function drawTexturedTerrain(
  ctx: CanvasRenderingContext2D,
  t: TerrainShape,
  biome: BiomeId,
  groundPattern: CanvasPattern | null,
  tileCells: number,
  k: number,
  lethalMode: 'full' | 'bankOnly',
): void {
  switch (t.terrainId) {
    case T_TREES:
      drawVegetation(ctx, t, false, k);
      return;
    case T_SHRUB:
      drawVegetation(ctx, t, true, k);
      return;
    case T_BRIDGE:
      if (t.kind === 'rect') drawBridgeRect(ctx, t, k);
      else drawPatternTerrain(ctx, t, biome, groundPattern, tileCells, k);
      return;
    case T_ROAD:
      drawRoadTerrain(ctx, t, tileCells, k);
      return;
    case T_RIVER:
    case T_LAVA:
      drawLethalTerrain(ctx, t, tileCells, k, lethalMode);
      return;
    default:
      drawPatternTerrain(ctx, t, biome, groundPattern, tileCells, k);
  }
}

/* ───────────────────────── 墙体：连续墙链构建 ───────────────────────── */

export interface WallChain {
  readonly wallId: number;
  readonly thickness: number;
  readonly points: readonly Point[];
  readonly closed: boolean;
}

const NODE_PRECISION = 50; // 0.02 格容差内视为同一端点

function nodeKey(x: number, y: number): string {
  return `${Math.round(x * NODE_PRECISION)}:${Math.round(y * NODE_PRECISION)}`;
}

/**
 * 把首尾相接的胶囊墙段合并成连续墙链（同一材质 + 同一厚度）：
 * - 从端点度数 = 1 的开放端出发走链；分支节点（度数 ≥ 3）处断开成多条链；
 * - 全部度数为 2 的连通分量视为闭合环；
 * - 每条胶囊墙恰好被一条链覆盖一次。
 */
export function buildWallChains(walls: readonly MapWall[]): WallChain[] {
  const groups = new Map<string, Array<Extract<MapWall, { shape: 'capsule' }>>>();
  for (const w of walls) {
    if (w.shape !== 'capsule') continue;
    const key = `${w.wallId}|${w.thickness.toFixed(3)}`;
    const list = groups.get(key) ?? [];
    list.push(w);
    groups.set(key, list);
  }

  const chains: WallChain[] = [];
  for (const list of groups.values()) {
    const edges = list.map((w) => {
      const a = { x: w.x1, y: w.y1 };
      const b = { x: w.x2, y: w.y2 };
      return { a, b, ka: nodeKey(a.x, a.y), kb: nodeKey(b.x, b.y) };
    });
    const nodes = new Map<string, { p: Point; edges: number[] }>();
    const addNode = (key: string, p: Point, edgeIndex: number): void => {
      const node = nodes.get(key);
      if (node) node.edges.push(edgeIndex);
      else nodes.set(key, { p: { x: p.x, y: p.y }, edges: [edgeIndex] });
    };
    edges.forEach((e, i) => {
      addNode(e.ka, e.a, i);
      addNode(e.kb, e.b, i);
    });

    const used = new Array<boolean>(edges.length).fill(false);
    const walk = (startEdge: number, startKey: string, startPoint: Point): WallChain => {
      const pts: Point[] = [{ x: startPoint.x, y: startPoint.y }];
      let curEdge = startEdge;
      let curKey = startKey;
      while (curEdge >= 0 && !used[curEdge]) {
        used[curEdge] = true;
        const e = edges[curEdge];
        const nextKey = e.ka === curKey ? e.kb : e.ka;
        const nextPt = e.ka === curKey ? e.b : e.a;
        pts.push({ x: nextPt.x, y: nextPt.y });
        curKey = nextKey;
        const node = nodes.get(curKey);
        const nextEdge = node?.edges.find((ei) => !used[ei]) ?? -1;
        curEdge = nextEdge;
      }
      const closed = pts.length > 2 && nodeKey(pts[0].x, pts[0].y) === nodeKey(pts[pts.length - 1].x, pts[pts.length - 1].y);
      if (closed) pts.pop();
      return { wallId: list[0].wallId, thickness: list[0].thickness, points: pts, closed };
    };

    // 先走开放链（从度数为 1 的端点出发）
    for (const [key, node] of nodes) {
      if (node.edges.length !== 1) continue;
      const ei = node.edges[0];
      if (used[ei]) continue;
      chains.push(walk(ei, key, node.p));
    }
    // 剩余边：闭合环或分支之间的残余段
    for (let i = 0; i < edges.length; i += 1) {
      if (used[i]) continue;
      chains.push(walk(i, edges[i].ka, edges[i].a));
    }
  }
  return chains;
}

/** 按墙厚反推贴图缩放（格/像素）：墙厚方向恰好铺满整数行纹样 */
export function wallTextureScale(model: WallArtModel, thickness: number): number {
  const rowsAcross = Math.max(1, Math.round(thickness / model.visualRowCells));
  return thickness / (rowsAcross * model.unitH);
}

/* ───────────────────────── 墙体：几何与贴图绘制 ───────────────────────── */

/**
 * 墙链绘制点：平切端头（endCap='flat'）的开放链把首尾沿走向各外延半个墙厚 ——
 * 只把胶囊碰撞体的圆帽换成了平帽，视觉墙面全长仍与碰撞体一致，不会视觉缩水。
 */
function chainDrawPoints(chain: WallChain, endCap: 'round' | 'flat'): readonly Point[] {
  const pts = chain.points;
  if (endCap !== 'flat' || chain.closed || pts.length < 2) return pts;
  const out = pts.map((p) => ({ x: p.x, y: p.y }));
  const half = chain.thickness / 2;
  const first = out[0]!;
  const second = out[1]!;
  const l0 = Math.hypot(second.x - first.x, second.y - first.y);
  if (l0 > 1e-6) {
    first.x -= ((second.x - first.x) / l0) * half;
    first.y -= ((second.y - first.y) / l0) * half;
  }
  const prev = out[out.length - 2]!;
  const last = out[out.length - 1]!;
  const l1 = Math.hypot(last.x - prev.x, last.y - prev.y);
  if (l1 > 1e-6) {
    last.x += ((last.x - prev.x) / l1) * half;
    last.y += ((last.y - prev.y) / l1) * half;
  }
  return out;
}

function traceChainPath(ctx: CanvasRenderingContext2D, chain: WallChain, endCap: 'round' | 'flat' = 'round'): void {
  const pts = chainDrawPoints(chain, endCap);
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i]!.x, pts[i]!.y);
  if (chain.closed) ctx.closePath();
}

function fillChainGeometry(
  ctx: CanvasRenderingContext2D,
  chain: WallChain,
  extra: number,
  endCap: 'round' | 'flat' = 'round',
): void {
  traceChainPath(ctx, chain, endCap);
  ctx.lineWidth = chain.thickness + extra;
  ctx.lineCap = chain.closed || endCap === 'round' ? 'round' : 'butt';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** 墙链对应的端头形态（取自墙体美术模型，供投影 / 描边 / 贴图统一口径） */
function chainEndCap(chain: WallChain): 'round' | 'flat' {
  const spec = getWallSpec(chain.wallId);
  return spec ? getWallArt(spec.key).endCap : 'round';
}

function fillCircleGeometry(ctx: CanvasRenderingContext2D, w: Extract<MapWall, { shape: 'circle' }>, extra: number): void {
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius + extra / 2, 0, TAU);
  ctx.fill();
}

function rectWallFrame(w: Extract<MapWall, { shape: 'rect' }>): {
  cx: number;
  cy: number;
  rot: number;
  long: number;
  short: number;
  radius: number;
} {
  const cx = w.x + w.w / 2;
  const cy = w.y + w.h / 2;
  const rot = ((w.rotationDeg ?? 0) * Math.PI) / 180;
  const long = Math.max(w.w, w.h);
  const short = Math.min(w.w, w.h);
  // 让纹样行方向沿短边（墙厚），长边沿墙走向
  const extraRot = w.w >= w.h ? 0 : Math.PI / 2;
  const radius = Math.min(w.cornerRadius ?? 0.2, short / 2);
  return { cx, cy, rot: rot + extraRot, long, short, radius };
}

function fillRectGeometry(ctx: CanvasRenderingContext2D, w: Extract<MapWall, { shape: 'rect' }>, extra: number): void {
  const f = rectWallFrame(w);
  ctx.save();
  ctx.translate(f.cx, f.cy);
  ctx.rotate(f.rot);
  ctx.beginPath();
  ctx.roundRect(-f.long / 2 - extra / 2, -f.short / 2 - extra / 2, f.long + extra, f.short + extra, f.radius + extra / 2);
  ctx.fill();
  ctx.restore();
}

function drawChainTexture(
  ctx: CanvasRenderingContext2D,
  chain: WallChain,
  tile: HTMLCanvasElement,
  model: WallArtModel,
): void {
  const t = chain.thickness;
  const s = wallTextureScale(model, t);
  const pts = chainDrawPoints(chain, model.endCap);
  const segCount = chain.closed ? pts.length : pts.length - 1;
  const roundEnds = chain.closed || model.endCap === 'round';
  let phase = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const ang = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(ang);
    const pattern = createPatternMatrix(ctx, tile, s, 0, 0, s, -phase, -t / 2);
    ctx.fillStyle = pattern ?? model.baseColor;
    ctx.fillRect(0, -t / 2, L + 0.03, t);
    // 段端补圆：圆帽材质每段补圆；平切材质只在链内转角补圆（衔接下一段纹样），首尾保持平切收口
    if (roundEnds || i < segCount - 1) {
      ctx.beginPath();
      ctx.arc(L, 0, t / 2, 0, TAU);
      ctx.fill();
    }
    if (i === 0 && !chain.closed && roundEnds) {
      ctx.beginPath();
      ctx.arc(0, 0, t / 2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    phase += L;
  }
}

function drawCircleTexture(
  ctx: CanvasRenderingContext2D,
  w: Extract<MapWall, { shape: 'circle' }>,
  tile: HTMLCanvasElement,
  model: WallArtModel,
): void {
  const d = w.radius * 2;
  const s = wallTextureScale(model, d);
  const pattern = createPatternMatrix(ctx, tile, s, 0, 0, s, w.x - w.radius, w.y - w.radius);
  ctx.beginPath();
  ctx.arc(w.x, w.y, w.radius, 0, TAU);
  ctx.fillStyle = pattern ?? model.baseColor;
  ctx.fill();
}

function drawRectTexture(
  ctx: CanvasRenderingContext2D,
  w: Extract<MapWall, { shape: 'rect' }>,
  tile: HTMLCanvasElement,
  model: WallArtModel,
): void {
  const f = rectWallFrame(w);
  const s = wallTextureScale(model, f.short);
  ctx.save();
  ctx.translate(f.cx, f.cy);
  ctx.rotate(f.rot);
  ctx.beginPath();
  ctx.roundRect(-f.long / 2, -f.short / 2, f.long, f.short, f.radius);
  const pattern = createPatternMatrix(ctx, tile, s, 0, 0, s, -f.long / 2, -f.short / 2);
  ctx.fillStyle = pattern ?? model.baseColor;
  ctx.fill();
  ctx.restore();
}

/**
 * 墙体体积光：用材质自身的受光色 / 暗缝色画柔和的左上受光棱光与右下贴地暗边，
 * 替代旧版横贯墙面中心的识别色虚线（7 种墙体现已全部可摧毁，虚线不再承载信息，反而割裂材质）。
 */
function drawWallAccents(
  ctx: CanvasRenderingContext2D,
  chains: readonly WallChain[],
  circles: ReadonlyArray<Extract<MapWall, { shape: 'circle' }>>,
  rects: ReadonlyArray<Extract<MapWall, { shape: 'rect' }>>,
): void {
  ctx.save();
  ctx.lineJoin = 'round';

  // ① 胶囊墙链：左上受光柔光带 + 右下贴地暗边（均不超出墙体轮廓）
  for (const chain of chains) {
    const spec = getWallSpec(chain.wallId);
    if (!spec) continue;
    const model = getWallArt(spec.key);
    const t = chain.thickness;
    const cap = chain.closed || model.endCap === 'round' ? 'round' : 'butt';
    ctx.save();
    ctx.translate(-t * 0.055, -t * 0.075);
    traceChainPath(ctx, chain, model.endCap);
    ctx.lineCap = cap;
    ctx.strokeStyle = rgba(model.highlightColor, 0.26);
    ctx.lineWidth = Math.min(0.42, t * 0.3);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.translate(t * 0.05, t * 0.075);
    traceChainPath(ctx, chain, model.endCap);
    ctx.lineCap = cap;
    ctx.strokeStyle = rgba(model.seamColor, 0.26);
    ctx.lineWidth = Math.min(0.5, t * 0.36);
    ctx.stroke();
    ctx.restore();
  }

  // ② 圆形柱：左上受光弧 + 右下背光弧
  ctx.lineCap = 'round';
  for (const w of circles) {
    const spec = getWallSpec(w.wallId);
    if (!spec) continue;
    const model = getWallArt(spec.key);
    const r = w.radius;
    ctx.strokeStyle = rgba(model.highlightColor, 0.32);
    ctx.lineWidth = Math.max(0.12, r * 0.14);
    ctx.beginPath();
    ctx.arc(w.x - r * 0.04, w.y - r * 0.04, r * 0.74, Math.PI * 1.02, Math.PI * 1.72);
    ctx.stroke();
    ctx.strokeStyle = rgba(model.seamColor, 0.22);
    ctx.lineWidth = Math.max(0.14, r * 0.18);
    ctx.beginPath();
    ctx.arc(w.x + r * 0.04, w.y + r * 0.04, r * 0.7, Math.PI * 0.06, Math.PI * 0.74);
    ctx.stroke();
  }

  // ③ 矩形墙板：上 / 左内缘受光 + 下 / 右内缘背光
  for (const w of rects) {
    const spec = getWallSpec(w.wallId);
    if (!spec) continue;
    const model = getWallArt(spec.key);
    const f = rectWallFrame(w);
    const inset = Math.max(0.16, f.short * 0.1);
    ctx.save();
    ctx.translate(f.cx, f.cy);
    ctx.rotate(f.rot);
    const lx = -f.long / 2 + inset;
    const rx = f.long / 2 - inset;
    const ty = -f.short / 2 + inset;
    const by = f.short / 2 - inset;
    ctx.strokeStyle = rgba(model.highlightColor, 0.28);
    ctx.lineWidth = Math.max(0.1, f.short * 0.09);
    ctx.beginPath();
    ctx.moveTo(lx, by - inset * 0.4);
    ctx.lineTo(lx, ty);
    ctx.lineTo(rx - inset * 0.4, ty);
    ctx.stroke();
    ctx.strokeStyle = rgba(model.seamColor, 0.24);
    ctx.lineWidth = Math.max(0.12, f.short * 0.11);
    ctx.beginPath();
    ctx.moveTo(lx + inset * 0.4, by);
    ctx.lineTo(rx, by);
    ctx.lineTo(rx, ty + inset * 0.4);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawTexturedWalls(
  ctx: CanvasRenderingContext2D,
  walls: readonly MapWall[],
  opts: {
    shadow: boolean;
    outline: boolean;
    accent: boolean;
    damage?: 0 | 1 | 2;
    /** 逐墙受损档位（wall.id → 0/1/2）：存在时按墙取对应受损贴图，缺省墙用 damage */
    wallDamage?: ReadonlyMap<string, 0 | 1 | 2>;
  },
): void {
  const valid = walls.filter((w) => getWallSpec(w.wallId) !== null);
  if (valid.length === 0) return;
  const chains = buildWallChains(valid);
  const circles = valid.filter((w): w is Extract<MapWall, { shape: 'circle' }> => w.shape === 'circle');
  const rects = valid.filter((w): w is Extract<MapWall, { shape: 'rect' }> => w.shape === 'rect');
  const damage = opts.damage ?? 0;
  const wallDamage = opts.wallDamage;

  // ① 柔和落影：宽而淡的环境遮蔽 + 窄而深的接触影（让墙体"坐"进地面，不再像贴上去的胶囊）
  if (opts.shadow) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.10)';
    ctx.translate(0.34, 0.44);
    for (const chain of chains) fillChainGeometry(ctx, chain, 1.0, chainEndCap(chain));
    for (const w of circles) fillCircleGeometry(ctx, w, 0.9);
    for (const w of rects) fillRectGeometry(ctx, w, 0.9);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.translate(0.08, 0.1);
    for (const chain of chains) fillChainGeometry(ctx, chain, 0.24, chainEndCap(chain));
    for (const w of circles) fillCircleGeometry(ctx, w, 0.22);
    for (const w of rects) fillRectGeometry(ctx, w, 0.22);
    ctx.restore();
  }

  // ② 材质外描边：按每块墙体的 outlineColor / outlineExtra / endCap 绘制（深木褐仅属于木墙，不再套给冰/钢/岩）
  if (opts.outline) {
    for (const chain of chains) {
      const spec = getWallSpec(chain.wallId);
      if (!spec) continue;
      const model = getWallArt(spec.key);
      ctx.fillStyle = withAlpha(model.outlineColor, 0.86);
      ctx.strokeStyle = ctx.fillStyle;
      fillChainGeometry(ctx, chain, model.outlineExtra, model.endCap);
    }
    for (const w of circles) {
      const spec = getWallSpec(w.wallId);
      if (!spec) continue;
      const model = getWallArt(spec.key);
      ctx.fillStyle = withAlpha(model.outlineColor, 0.86);
      fillCircleGeometry(ctx, w, model.outlineExtra);
    }
    for (const w of rects) {
      const spec = getWallSpec(w.wallId);
      if (!spec) continue;
      const model = getWallArt(spec.key);
      ctx.fillStyle = withAlpha(model.outlineColor, 0.86);
      fillRectGeometry(ctx, w, model.outlineExtra);
    }
  }

  // ③ 材质贴图
  if (wallDamage && wallDamage.size > 0) {
    // 逐墙受损档位：同档位的连续胶囊墙段仍合并成链铺贴；不同档位在交界处自然分段
    // （受击跨过 2/3、1/3 阈值时，只有受损段换成开裂 / 破口贴图，未受损段保持完好）
    for (const level of [0, 1, 2] as const) {
      const bucket = valid.filter(
        (w) => w.shape === 'capsule' && (wallDamage.get(w.id) ?? damage) === level,
      );
      if (bucket.length === 0) continue;
      for (const chain of buildWallChains(bucket)) {
        const spec = getWallSpec(chain.wallId);
        if (!spec) continue;
        const model = getWallArt(spec.key);
        drawChainTexture(ctx, chain, getWallTile(model.key, level), model);
      }
    }
  } else {
    for (const chain of chains) {
      const spec = getWallSpec(chain.wallId);
      if (!spec) continue;
      const model = getWallArt(spec.key);
      drawChainTexture(ctx, chain, getWallTile(model.key, damage), model);
    }
  }
  for (const w of circles) {
    const spec = getWallSpec(w.wallId);
    if (!spec) continue;
    const model = getWallArt(spec.key);
    drawCircleTexture(ctx, w, getWallTile(model.key, wallDamage?.get(w.id) ?? damage), model);
  }
  for (const w of rects) {
    const spec = getWallSpec(w.wallId);
    if (!spec) continue;
    const model = getWallArt(spec.key);
    drawRectTexture(ctx, w, getWallTile(model.key, wallDamage?.get(w.id) ?? damage), model);
  }

  // ④ 材质体积光（受光棱光 + 贴地暗边）
  if (opts.accent) drawWallAccents(ctx, chains, circles, rects);
}

export interface TexturedWallsOptions {
  /** 柔和落影，默认 true */
  shadow?: boolean;
  /** 材质外描边，默认 true */
  outline?: boolean;
  /** 材质体积光，默认 true */
  accent?: boolean;
  /** 统一受损档位（缺省 0 完好） */
  damage?: 0 | 1 | 2;
  /** 逐墙受损档位（wall.id → 0/1/2），优先于 damage */
  wallDamage?: ReadonlyMap<string, 0 | 1 | 2>;
}

/**
 * 在给定 2D 上下文（世界格坐标系）上绘制一组墙体：
 * 战斗底图渲染与墙体美术预览共用同一路径，保证「建模 ↔ 贴图 ↔ 端头 / 描边」表现一致。
 */
export function paintTexturedWalls(
  ctx: CanvasRenderingContext2D,
  walls: readonly MapWall[],
  opts: TexturedWallsOptions = {},
): void {
  drawTexturedWalls(ctx, walls, {
    shadow: opts.shadow !== false,
    outline: opts.outline !== false,
    accent: opts.accent !== false,
    ...(opts.damage !== undefined ? { damage: opts.damage } : {}),
    ...(opts.wallDamage ? { wallDamage: opts.wallDamage } : {}),
  });
}

/* ───────────────────────── 外边界 / 标注 / 出生点 ───────────────────────── */

function drawTexturedBorder(ctx: CanvasRenderingContext2D, map: MapState): void {
  const palette = getBiomePalette(map.biome);
  const inset = BORDER_THICKNESS / 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(inset, inset, map.width - BORDER_THICKNESS, map.height - BORDER_THICKNESS, 1.2);
  ctx.strokeStyle = palette.borderAccent;
  ctx.lineWidth = BORDER_THICKNESS + 0.45;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.strokeStyle = palette.borderColor;
  ctx.lineWidth = BORDER_THICKNESS;
  ctx.stroke();
  ctx.strokeStyle = withAlpha(palette.borderAccent, 0.7);
  ctx.lineWidth = 0.18;
  ctx.beginPath();
  ctx.roundRect(
    BORDER_THICKNESS,
    BORDER_THICKNESS,
    map.width - BORDER_THICKNESS * 2,
    map.height - BORDER_THICKNESS * 2,
    0.6,
  );
  ctx.stroke();
  ctx.restore();
}

function landmarkColor(kind: string, color?: string): string {
  if (color) return color;
  if (kind === 'landmark') return '#fbbf24';
  if (kind === 'building-group') return '#38bdf8';
  return '#a78bfa';
}

function drawTexturedLandmarks(ctx: CanvasRenderingContext2D, map: MapState): void {
  ctx.save();
  for (const lm of map.landmarks) {
    const c = landmarkColor(lm.kind, lm.color);
    ctx.fillStyle = withAlpha(c, 0.05);
    ctx.beginPath();
    ctx.roundRect(lm.x, lm.y, lm.w, lm.h, 0.45);
    ctx.fill();
    ctx.strokeStyle = withAlpha(c, 0.85);
    ctx.lineWidth = 0.14;
    ctx.setLineDash([0.7, 0.5]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawTexturedSpawns(ctx: CanvasRenderingContext2D, map: MapState, k: number): void {
  const r = Math.max(9, Math.min(20, k * 0.7));
  const badge = (p: Point | null, label: 'P' | 'E', color: string): void => {
    if (!p) return;
    const cx = p.x * k;
    const cy = p.y * k;
    ctx.save();
    ctx.beginPath();
    if (label === 'P') {
      ctx.arc(cx, cy, r, 0, TAU);
    } else {
      ctx.moveTo(cx, cy - r * 1.12);
      ctx.lineTo(cx + r * 1.12, cy);
      ctx.lineTo(cx, cy + r * 1.12);
      ctx.lineTo(cx - r * 1.12, cy);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(7, 13, 25, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(r * 1.05)}px "Cascadia Code", Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 0.5);
    ctx.restore();
  };
  badge(map.player, 'P', '#38bdf8');
  badge(map.enemy, 'E', '#fb7185');
}

/* ───────────────────────── 对外入口 ───────────────────────── */

export interface TexturedMapOptions {
  /** 视口（世界格）：缺省为整张地图；高度缺省按画布比例推算 */
  view?: { x0: number; y0: number; w: number; h?: number };
  /** 每张地形贴图覆盖的世界格数，默认 5 */
  tileCells?: number;
  /** 每张主题地面贴图覆盖的世界格数，默认 7 */
  groundCells?: number;
  /** 是否绘制外边界墙，默认 true */
  border?: boolean;
  /** 是否绘制出生点 P / E 徽标，默认 false */
  spawns?: boolean;
  /** 是否绘制地标虚线框，默认 false */
  landmarks?: boolean;
  /** 墙体投影，默认 true */
  wallShadow?: boolean;
  /** 视口外框细线（切片示例用），默认 false */
  frame?: boolean;
  /** 逐墙受损档位（wall.id → 0 完好 / 1 受损 / 2 濒毁）；战斗中墙体掉血后换用对应受损贴图 */
  wallDamage?: ReadonlyMap<string, 0 | 1 | 2>;
  /** 内部使用：致命地形只画岸线（供流动动画底图使用），默认 full */
  lethalMode?: 'full' | 'bankOnly';
}

/** 把地图（或其中一个视口切片）用贴图渲染到给定 2D 上下文 */
export function renderTexturedMap(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  opts: TexturedMapOptions = {},
): void {
  const canvas = ctx.canvas;
  const tileCells = opts.tileCells ?? TEXTURED_TILE_CELLS;
  const groundCells = opts.groundCells ?? TEXTURED_GROUND_CELLS;
  const view = opts.view ?? { x0: 0, y0: 0, w: map.width };
  const viewW = view.w;
  const viewH = view.h ?? (viewW * canvas.height) / canvas.width;
  const k = canvas.width / viewW;
  const ox = view.x0;
  const oy = view.y0;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);

  const palette = getBiomePalette(map.biome);
  const groundPattern = makeWorldPattern(ctx, getGroundTile(map.biome), groundCells);
  ctx.fillStyle = groundPattern ?? palette.groundColor;
  ctx.fillRect(ox, oy, viewW, viewH);

  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, viewW, viewH);
  ctx.clip();

  const vx1 = ox + viewW;
  const vy1 = oy + viewH;
  const lethalMode = opts.lethalMode ?? 'full';
  for (const t of map.terrains) {
    if (!intersectsView(terrainBounds(t), ox, oy, vx1, vy1)) continue;
    drawTexturedTerrain(ctx, t, map.biome, groundPattern, tileCells, k, lethalMode);
  }
  const visibleWalls = map.walls.filter((w) => intersectsView(wallBounds(w), ox, oy, vx1, vy1));
  drawTexturedWalls(ctx, visibleWalls, {
    shadow: opts.wallShadow !== false,
    outline: true,
    accent: true,
    ...(opts.wallDamage ? { wallDamage: opts.wallDamage } : {}),
  });

  if (opts.landmarks) drawTexturedLandmarks(ctx, map);
  if (opts.border !== false) drawTexturedBorder(ctx, map);
  if (opts.frame) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 0.14;
    ctx.strokeRect(ox + 0.07, oy + 0.07, viewW - 0.14, viewH - 0.14);
  }
  ctx.restore();

  if (opts.spawns) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    ctx.translate(-ox * k, -oy * k);
    drawTexturedSpawns(ctx, map, k);
    ctx.restore();
  }
}

/** 创建一张整图贴图化画布（宽度固定，高度按地图宽高比） */
export function renderMapToCanvas(
  map: MapState,
  opts: TexturedMapOptions & { width?: number } = {},
): HTMLCanvasElement {
  const { width = 1500, ...rest } = opts;
  const height = Math.round((width * map.height) / map.width);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    renderTexturedMap(ctx, map, { ...rest, view: rest.view ?? { x0: 0, y0: 0, w: map.width, h: map.height } });
  }
  return canvas;
}

/* ───────────────────────── 墙体材质实装示例 ───────────────────────── */

/**
 * 墙体实装小舞台：在深色底上把某一种墙体材质贴到「胶囊墙段 + 圆形承重柱 + 矩形墙板」上，
 * 带外描边与机制识别线（虚线 = 可摧毁 / 实线 = 不可摧毁），用于展示墙体区分度。
 */
export function renderWallShowcaseCanvas(
  wallKey: string,
  damage: 0 | 1 | 2 = 0,
  width = 380,
  height = 132,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const model = getWallArt(wallKey);
  const spec = getWallSpec(model.wallId);
  const destructible = spec?.destructible ?? model.destructible;

  // 背景：深色沙盘底 + 细网格
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0e1a2e');
  bg.addColorStop(1, '#0a1322');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.07)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= width; gx += 20) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 0; gy <= height; gy += 20) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // 以“世界格 → 像素”比例构造三种墙体形状（1 格 = 24px）
  const cellPx = 24;
  const toWorld = (px: number, py: number): Point => ({ x: px / cellPx, y: py / cellPx });
  const wallA = toWorld(24, height * 0.66);
  const wallB = toWorld(width - 24, height * 0.66);
  const pillar = toWorld(width * 0.5, height * 0.42);
  const slabCenter = toWorld(width * 0.5, height * 0.4);

  const shapes: MapWall[] = [
    { id: 's-cap', wallId: model.wallId, shape: 'capsule', x1: wallA.x, y1: wallA.y, x2: wallB.x, y2: wallB.y, thickness: 1.45 },
    { id: 's-pillar', wallId: model.wallId, shape: 'circle', x: pillar.x, y: pillar.y, radius: 1.05 },
    {
      id: 's-slab',
      wallId: model.wallId,
      shape: 'rect',
      x: slabCenter.x - 1.35,
      y: slabCenter.y - 0.95,
      w: 2.7,
      h: 1.9,
      rotationDeg: -8,
      cornerRadius: 0.2,
    },
  ];

  ctx.save();
  ctx.scale(cellPx, cellPx);
  drawTexturedWalls(ctx, shapes, { shadow: true, outline: true, accent: true, damage });
  ctx.restore();

  // 角标：材质名 / 可摧毁标记
  ctx.fillStyle = 'rgba(7, 13, 25, 0.82)';
  ctx.beginPath();
  ctx.roundRect(10, 10, 96, 22, 5);
  ctx.fill();
  ctx.fillStyle = model.accentColor;
  ctx.font = '600 11px "Microsoft YaHei", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${model.name}`, 18, 22);
  ctx.fillStyle = destructible ? '#fdba74' : '#94a3b8';
  ctx.textAlign = 'right';
  ctx.fillText(destructible ? '可摧毁' : '不可摧毁', width - 14, height - 14);
  ctx.textAlign = 'left';
  return canvas;
}

/* ───────────────────────── 流动与喷发动画 ───────────────────────── */

export interface LavaEmitter {
  readonly x: number;
  readonly y: number;
  readonly period: number;
  readonly phase: number;
  readonly seed: number;
}

export interface EruptionSample {
  readonly active: boolean;
  /** 0..1 喷发进度（active 时有意义） */
  readonly progress: number;
}

/** 单次喷发持续时长（秒） */
export const LAVA_ERUPTION_DURATION = 1.6;

/** 在岩浆地形上按固定种子撒布喷发口（同一张图结果确定一致） */
export function buildLavaEmitters(map: MapState, maxEmitters = 26): LavaEmitter[] {
  const out: LavaEmitter[] = [];
  let shapeIndex = 0;
  for (const t of map.terrains) {
    if (t.terrainId !== T_LAVA) continue;
    const seed = (stringSeed(t.id) ^ (shapeIndex * 2654435761)) >>> 0;
    const half = shapeHalfExtent(t);
    const spacing = Math.max(6.5, Math.min(16, half * 0.85));
    const pts = interiorScatterPoints(t, spacing, seed);
    for (let i = 0; i < pts.length && out.length < maxEmitters; i += 1) {
      // 只保留最终仍是岩浆（未被桥面 / 地面 / 软地形覆盖）、且不在墙体里的点
      if (getTerrainAtPoint(map, pts[i].x, pts[i].y) !== T_LAVA) continue;
      if (map.walls.some((w) => isPointInWall(w, pts[i].x, pts[i].y))) continue;
      const h = hash01(i + 5, seed + 13);
      const period = 4.4 + h * 3.6;
      const phase = hash01(i + 9, seed + 29) * period;
      out.push({
        x: pts[i].x,
        y: pts[i].y,
        period,
        phase,
        seed: Math.floor(hash01(i + 21, seed) * 1e6) + 1,
      });
    }
    shapeIndex += 1;
  }
  return out;
}

/** 采样某喷发口在给定时刻是否正在喷发及进度（纯函数，可测试） */
export function sampleLavaEruption(emitter: LavaEmitter, timeSec: number): EruptionSample {
  const period = emitter.period;
  const local = (((timeSec + emitter.phase) % period) + period) % period;
  if (local >= LAVA_ERUPTION_DURATION) return { active: false, progress: 0 };
  return { active: true, progress: local / LAVA_ERUPTION_DURATION };
}

interface LethalAnimInfo {
  readonly shape: TerrainShape;
  readonly isLava: boolean;
  readonly kind: 'path' | 'swirl' | 'drift';
  readonly center: Point[];
  readonly cum: number[];
  readonly total: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly speed: number;
  readonly seed: number;
}

function isLethalShape(t: TerrainShape): boolean {
  return t.terrainId === T_RIVER || t.terrainId === T_LAVA;
}

function buildLethalAnimInfo(t: TerrainShape, index: number): LethalAnimInfo {
  const isLava = t.terrainId === T_LAVA;
  const seed = stringSeed(t.id) + index * 977;
  const speed = isLava ? 0.55 : 2.6; // 贴图流动速度（格 / 秒）
  if (t.kind === 'path') {
    const center = sampleOpenSpline(t.points, 14);
    const cum: number[] = [0];
    for (let i = 1; i < center.length; i += 1) {
      cum.push(cum[i - 1] + Math.hypot(center[i].x - center[i - 1].x, center[i].y - center[i - 1].y));
    }
    const total = cum[cum.length - 1] || 1;
    return { shape: t, isLava, kind: 'path', center, cum, total, dirX: 1, dirY: 0, speed, seed };
  }
  if (t.kind === 'ring') {
    // 环形岩浆 / 环形河：贴图绕中心缓慢旋转，形成绕环流动感
    return { shape: t, isLava, kind: 'swirl', center: [], cum: [], total: 1, dirX: 1, dirY: 0, speed: isLava ? 0.055 : 0.09, seed };
  }
  const b = terrainBounds(t);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const horizontal = w >= h;
  return {
    shape: t,
    isLava,
    kind: 'drift',
    center: [],
    cum: [],
    total: 1,
    dirX: horizontal ? 1 : 0,
    dirY: horizontal ? 0 : 1,
    speed,
    seed,
  };
}

function sampleAlong(info: LethalAnimInfo, s: number): { x: number; y: number; tx: number; ty: number } {
  const total = info.total;
  const d = ((s % total) + total) % total;
  let lo = 0;
  let hi = info.cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (info.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const a = info.center[lo];
  const b = info.center[Math.min(lo + 1, info.center.length - 1)];
  const seg = info.cum[hi] - info.cum[lo] || 1;
  const tt = (d - info.cum[lo]) / seg;
  const tx = b.x - a.x;
  const ty = b.y - a.y;
  const len = Math.hypot(tx, ty) || 1;
  return { x: a.x + tx * tt, y: a.y + ty * tt, tx: tx / len, ty: ty / len };
}

function drawAnimatedLethal(
  ctx: CanvasRenderingContext2D,
  info: LethalAnimInfo,
  timeSec: number,
  tileCells: number,
): void {
  const t = info.shape;
  const isLava = info.isLava;
  const key = isLava ? 'lava' : 'river';
  const model = getTerrainArt(key);
  const tile = getTerrainTile(key);
  const scale = tileCells / MAP_ART_TILE_SIZE;

  if (t.kind === 'path') {
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      const offX = info.dirX * info.speed * timeSec;
      const offY = info.dirY * info.speed * timeSec;
      const m = new DOMMatrix();
      m.translateSelf(offX, offY);
      m.scaleSelf(scale, scale);
      pattern.setTransform(m);
      ctx.save();
      ctx.strokeStyle = pattern;
      ctx.lineWidth = t.width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      traceRibbonPath(ctx, t.points);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = model.baseColor;
      ctx.lineWidth = t.width;
      ctx.lineCap = 'round';
      traceRibbonPath(ctx, t.points);
      ctx.stroke();
      ctx.restore();
    }
    // 中心流光虚线：沿流向滚动
    ctx.save();
    ctx.strokeStyle = isLava ? 'rgba(255, 230, 120, 0.6)' : 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = isLava ? 0.32 : 0.24;
    ctx.setLineDash(isLava ? [1.2, 3.0] : [1.8, 2.8]);
    ctx.lineDashOffset = -timeSec * (isLava ? 1.5 : 2.8);
    ctx.lineCap = 'round';
    ctx.beginPath();
    info.center.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    ctx.restore();
    // 沿中心线移动的波光短弧（河）/ 流动火点（岩浆）
    const count = isLava ? 5 : 8;
    const spacing = info.total / count;
    const moveSpeed = isLava ? 1.2 : 3.4;
    for (let i = 0; i < count; i += 1) {
      const s = timeSec * moveSpeed + i * spacing + hash01(i, info.seed) * spacing * 0.6;
      const pt = sampleAlong(info, s);
      const lat = (hash01(i + 13, info.seed) - 0.5) * t.width * 0.56;
      const x = pt.x - pt.ty * lat;
      const y = pt.y + pt.tx * lat;
      const pulse = 0.55 + 0.45 * Math.sin(timeSec * 2.2 + i * 1.7);
      if (isLava) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, 1.15);
        g.addColorStop(0, `rgba(255, 236, 150, ${(0.58 * pulse).toFixed(3)})`);
        g.addColorStop(0.5, `rgba(255, 150, 40, ${(0.36 * pulse).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 90, 20, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, 1.15, 0, TAU);
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(pt.ty, pt.tx));
        ctx.strokeStyle = `rgba(214, 240, 255, ${(0.5 * pulse).toFixed(3)})`;
        ctx.lineWidth = 0.16;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-1.3, 0);
        ctx.quadraticCurveTo(0, -0.42, 1.3, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
    return;
  }

  if (t.kind === 'ring') {
    const pattern = ctx.createPattern(tile, 'repeat');
    if (pattern) {
      const ang = timeSec * info.speed * (isLava ? 1 : 1.7);
      const m = new DOMMatrix();
      m.translateSelf(t.cx, t.cy);
      m.rotateSelf((ang * 180) / Math.PI);
      m.translateSelf(-t.cx, -t.cy);
      m.scaleSelf(scale, scale);
      pattern.setTransform(m);
      ctx.save();
      ctx.fillStyle = pattern;
      traceClosedTerrainPath(ctx, t);
      ctx.fill('evenodd');
      ctx.restore();
    }
    // 环流虚线（沿环滚动）
    const rot = ((t.rotationDeg ?? 0) * Math.PI) / 180;
    const rx = (t.rxOuter + t.rxInner) / 2;
    const ry = (t.ryOuter + t.ryInner) / 2;
    ctx.save();
    ctx.strokeStyle = isLava ? 'rgba(255, 230, 120, 0.55)' : 'rgba(186, 230, 253, 0.4)';
    ctx.lineWidth = isLava ? 0.34 : 0.24;
    ctx.setLineDash(isLava ? [1.4, 3.2] : [2.0, 3.0]);
    ctx.lineDashOffset = -timeSec * (isLava ? 1.6 : 2.4);
    ctx.beginPath();
    ctx.ellipse(t.cx, t.cy, rx, ry, rot, 0, TAU);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 封闭水面 / 岩浆池：沿长轴漂移
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern) {
    const m = new DOMMatrix();
    m.translateSelf(info.dirX * info.speed * timeSec, info.dirY * info.speed * timeSec);
    m.scaleSelf(scale, scale);
    pattern.setTransform(m);
    ctx.save();
    ctx.fillStyle = pattern;
    traceClosedTerrainPath(ctx, t);
    ctx.fill('evenodd');
    ctx.restore();
  }
}

function drawLavaEruptions(ctx: CanvasRenderingContext2D, emitters: readonly LavaEmitter[], timeSec: number): void {
  for (let idx = 0; idx < emitters.length; idx += 1) {
    const e = emitters[idx];
    const sample = sampleLavaEruption(e, timeSec);
    if (!sample.active) continue;
    const p = sample.progress;
    const cycle = Math.floor((timeSec + e.phase) / e.period);
    const rnd = (n: number): number => hash01(e.seed * 131 + cycle * 17 + n, idx * 29 + 7);

    if (p < 0.28) {
      // 前摇：表面熔泡鼓起 + 蓄能发光
      const bp = p / 0.28;
      const r = 0.7 + bp * 1.7;
      const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, r * 2.4);
      g.addColorStop(0, `rgba(255, 244, 190, ${(0.42 + bp * 0.45).toFixed(3)})`);
      g.addColorStop(0.35, `rgba(255, 190, 11, ${(0.38 + bp * 0.36).toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 90, 20, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(e.x, e.y, r * 2.4, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(e.x, e.y, r * 0.6, 0, TAU);
      ctx.fillStyle = `rgba(255, 214, 102, ${(0.45 + bp * 0.42).toFixed(3)})`;
      ctx.fill();
      ctx.lineWidth = 0.16;
      ctx.strokeStyle = `rgba(255, 243, 196, ${(0.45 + bp * 0.42).toFixed(3)})`;
      ctx.stroke();
      continue;
    }

    // 主爆发：闪光 + 冲击环 + 熔滴 + 火星
    const bp = (p - 0.28) / 0.72;
    const fade = Math.pow(1 - bp, 1.4);
    const flashR = 3.2 + bp * 2.4;
    const fg = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, flashR);
    fg.addColorStop(0, `rgba(255, 248, 214, ${(0.9 * fade).toFixed(3)})`);
    fg.addColorStop(0.35, `rgba(255, 190, 11, ${(0.62 * fade).toFixed(3)})`);
    fg.addColorStop(1, 'rgba(255, 90, 20, 0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(e.x, e.y, flashR, 0, TAU);
    ctx.fill();

    const ringR = 0.9 + bp * 5.6;
    ctx.strokeStyle = `rgba(255, 214, 102, ${(0.75 * fade).toFixed(3)})`;
    ctx.lineWidth = 0.12 + 0.36 * fade;
    ctx.beginPath();
    ctx.arc(e.x, e.y, ringR, 0, TAU);
    ctx.stroke();

    const drops = 12 + Math.floor(rnd(0) * 6);
    const ease = 1 - Math.pow(1 - bp, 2);
    for (let j = 0; j < drops; j += 1) {
      const ang = rnd(j + 1) * TAU;
      const speed = 3.4 + rnd(j + 41) * 5.6;
      const dist = speed * ease;
      const px = e.x + Math.cos(ang) * dist;
      const py = e.y + Math.sin(ang) * dist;
      const size = (0.44 - 0.28 * bp) * (0.55 + rnd(j + 83) * 0.75);
      const alpha = Math.pow(1 - bp, 0.8);
      const core = mixHex('#fff3c4', '#ff7a1f', Math.min(1, bp * 1.4));
      const col = bp > 0.62 ? mixHex(core, '#c9370f', Math.min(1, (bp - 0.62) * 2.2)) : core;
      const dg = ctx.createRadialGradient(px, py, 0, px, py, size * 3.4);
      dg.addColorStop(0, rgba(col, 0.85 * alpha));
      dg.addColorStop(0.45, rgba('#ff7a1f', 0.4 * alpha));
      dg.addColorStop(1, 'rgba(255, 90, 20, 0)');
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(px, py, size * 3.4, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgba(col, alpha);
      ctx.beginPath();
      ctx.arc(px, py, size, 0, TAU);
      ctx.fill();
    }

    const sparks = 7;
    for (let j = 0; j < sparks; j += 1) {
      const ang = rnd(j + 131) * TAU;
      const speed = 7 + rnd(j + 173) * 6;
      const dist = speed * ease;
      const px = e.x + Math.cos(ang) * dist;
      const py = e.y + Math.sin(ang) * dist;
      const alpha = Math.pow(1 - bp, 1.6);
      ctx.fillStyle = `rgba(255, 236, 170, ${(0.85 * alpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, 0.12 + 0.1 * (1 - bp), 0, TAU);
      ctx.fill();
    }
  }
}

/** 从动画层（仅含流动的河流 / 岩浆）中挖掉绘制顺序在其之后的遮挡地形 */
function eraseTerrainShape(ctx: CanvasRenderingContext2D, t: TerrainShape): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  if (t.kind === 'path') {
    traceRibbonPath(ctx, t.points);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = t.width + 0.9;
    ctx.stroke();
  } else {
    traceClosedTerrainPath(ctx, t);
    ctx.fill('evenodd');
  }
  ctx.restore();
}

type WallEraseCircle = Extract<MapWall, { shape: 'circle' }>;
type WallEraseRect = Extract<MapWall, { shape: 'rect' }>;

interface WallEraseShapes {
  chains: ReturnType<typeof buildWallChains>;
  circles: WallEraseCircle[];
  rects: WallEraseRect[];
}

/** 墙体静止不变：链 / 圆形 / 矩形分组只算一次，动画帧直接复用 */
function prepareWallEraseShapes(walls: readonly MapWall[]): WallEraseShapes {
  const valid = walls.filter((w) => getWallSpec(w.wallId) !== null);
  return {
    chains: buildWallChains(valid),
    circles: valid.filter((w): w is WallEraseCircle => w.shape === 'circle'),
    rects: valid.filter((w): w is WallEraseRect => w.shape === 'rect'),
  };
}

/** 从动画层中挖掉墙体（含外描边与投影），让底图墙体压在流动贴图之上 */
function eraseWallsShape(
  ctx: CanvasRenderingContext2D,
  walls: readonly MapWall[],
  shapes: WallEraseShapes = prepareWallEraseShapes(walls),
): void {
  const { chains, circles, rects } = shapes;
  if (chains.length === 0 && circles.length === 0 && rects.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  for (const chain of chains) {
    const destructible = getWallSpec(chain.wallId)?.destructible ?? true;
    fillChainGeometry(ctx, chain, destructible ? 0.62 : 0.74);
  }
  for (const w of circles) {
    const destructible = getWallSpec(w.wallId)?.destructible ?? true;
    fillCircleGeometry(ctx, w, destructible ? 0.62 : 0.74);
  }
  for (const w of rects) {
    const destructible = getWallSpec(w.wallId)?.destructible ?? true;
    fillRectGeometry(ctx, w, destructible ? 0.62 : 0.74);
  }
  // 投影偏移 (0.42, 0.52) 区域一并挖掉
  ctx.translate(0.42, 0.52);
  for (const chain of chains) fillChainGeometry(ctx, chain, 0.36);
  for (const w of circles) fillCircleGeometry(ctx, w, 0.3);
  for (const w of rects) fillRectGeometry(ctx, w, 0.3);
  ctx.restore();
}

function eraseBorderShape(ctx: CanvasRenderingContext2D, map: MapState): void {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.strokeStyle = '#000';
  ctx.lineJoin = 'round';
  const inset = BORDER_THICKNESS / 2;
  ctx.beginPath();
  ctx.roundRect(inset, inset, map.width - BORDER_THICKNESS, map.height - BORDER_THICKNESS, 1.2);
  ctx.lineWidth = BORDER_THICKNESS + 1.2;
  ctx.stroke();
  ctx.restore();
}

/** 致命地形羽化遮罩：把动画层裁剪为边缘柔和的河流 / 岩浆区域 */
function buildLethalMaskCanvas(
  map: MapState,
  width: number,
  height: number,
  k: number,
  ox: number,
  oy: number,
): HTMLCanvasElement {
  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const mctx = mask.getContext('2d');
  if (!mctx) return mask;
  mctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
  mctx.filter = `blur(${Math.max(1, 0.16 * k).toFixed(2)}px)`;
  mctx.fillStyle = '#fff';
  mctx.strokeStyle = '#fff';
  for (const t of map.terrains) {
    if (!isLethalShape(t)) continue;
    if (t.kind === 'path') {
      traceRibbonPath(mctx, t.points);
      mctx.lineCap = 'round';
      mctx.lineJoin = 'round';
      mctx.lineWidth = t.width;
      mctx.stroke();
    } else {
      traceClosedTerrainPath(mctx, t);
      mctx.fill('evenodd');
    }
  }
  mctx.filter = 'none';
  return mask;
}

export interface AnimatedTexturedMapOptions extends TexturedMapOptions {
  /** 动画速度倍率，默认 1 */
  speed?: number;
  /** 动画刷新率，默认 20fps；地图流水是背景层，把主线程留给战斗渲染 */
  fps?: number;
  /** 地图边缘羽化宽度（世界格）：让底图边缘淡入远景背景；0 = 不羽化（默认） */
  edgeFeather?: number;
  /** 地图边缘起保持完全透明的宽度（世界格）：通常取玩家不可到达的边界区，默认 0 */
  edgeFeatherHold?: number;
}

export interface AnimatedTexturedMapHandle {
  /** 停止动画循环 */
  stop(): void;
  /** 立即按给定时间（秒）渲染一帧 */
  renderAt(timeSec: number): void;
}

/**
 * 启动贴图化地图的流动 / 喷发动画：
 * - 静态底图（地面、软地形、墙体、岸线、边界）只渲染一次；
 * - 每帧在独立动画层重绘河流 / 岩浆贴图（沿流向滚动、环形绕中心旋转、封闭水域沿长轴漂移），
 *   叠加滚动流光虚线、水面波光短弧 / 流动火点；再按绘制顺序挖掉后续遮挡地形、墙体与边界；
 * - 动画层经羽化遮罩裁剪后与底图合成，边缘与岸线柔和衔接；
 * - 最上层绘制岩浆喷发：前摇熔泡鼓起 → 闪光 + 冲击波环 + 熔滴与火星四溅。
 */
export function startAnimatedTexturedMap(
  canvas: HTMLCanvasElement,
  map: MapState,
  opts: AnimatedTexturedMapOptions = {},
): AnimatedTexturedMapHandle {
  const { speed = 1, ...restOpts } = opts;
  const width = canvas.width;
  const height = canvas.height;
  const ctx = canvas.getContext('2d');
  const tileCells = restOpts.tileCells ?? TEXTURED_TILE_CELLS;
  const groundCells = restOpts.groundCells ?? TEXTURED_GROUND_CELLS;
  const view = restOpts.view ?? { x0: 0, y0: 0, w: map.width };
  const viewW = view.w;
  const viewH = view.h ?? (viewW * height) / width;
  const k = width / viewW;
  const ox = view.x0;
  const oy = view.y0;
  const vx1 = ox + viewW;
  const vy1 = oy + viewH;
  // 边缘羽化宽度（世界格 → 画布像素）：只在一开始处理一次静态底图，
  // 动画层绘制时向内收缩同样的宽度，避免把边缘的渐变透明重新盖住。
  const edgeFeatherCells = Math.max(0, restOpts.edgeFeather ?? 0);
  const edgeFeatherPx = edgeFeatherCells * k;
  const edgeFeatherHoldPx = Math.max(0, restOpts.edgeFeatherHold ?? 0) * k;

  // 静态底图（致命地形只保留柔和岸线，水面 / 岩浆由动画层逐帧绘制）
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = width;
  baseCanvas.height = height;
  const bctx = baseCanvas.getContext('2d');
  if (bctx) {
    renderTexturedMap(bctx, map, {
      ...restOpts,
      tileCells,
      groundCells,
      view: { x0: ox, y0: oy, w: viewW, h: viewH },
      spawns: false,
      landmarks: false,
      frame: false,
      border: restOpts.border !== false,
      lethalMode: 'bankOnly',
    });
    if (edgeFeatherPx > 1) applyEdgeFeather(baseCanvas, edgeFeatherPx, edgeFeatherHoldPx);
  }

  const lethalInfos: LethalAnimInfo[] = [];
  const lethalIndices: number[] = [];
  const lethalBounds: Bounds[] = [];
  map.terrains.forEach((t, i) => {
    if (!isLethalShape(t)) return;
    const b = terrainBounds(t);
    if (!intersectsView(b, ox, oy, vx1, vy1)) return;
    lethalInfos.push(buildLethalAnimInfo(t, i));
    lethalIndices.push(i);
    lethalBounds.push(b);
  });
  const hasLethal = lethalInfos.length > 0;
  const infoByShape = new Map<TerrainShape, LethalAnimInfo>();
  for (const info of lethalInfos) infoByShape.set(info.shape, info);
  const overlaps = (a: Bounds, b: Bounds): boolean => a.x1 >= b.x0 && a.x0 <= b.x1 && a.y1 >= b.y0 && a.y0 <= b.y1;
  // 非致命地形：仅当存在绘制顺序更早、且与之相交的致命地形时，才需要从动画层挖掉
  const eraseFlags: boolean[] = map.terrains.map((t, i) => {
    if (isLethalShape(t)) return false;
    const b = terrainBounds(t);
    if (!intersectsView(b, ox, oy, vx1, vy1)) return false;
    return lethalIndices.some((j) => j < i && overlaps(b, terrainBounds(map.terrains[j])));
  });
  const visibleWalls = map.walls.filter((w) => intersectsView(wallBounds(w), ox, oy, vx1, vy1));
  const wallEraseShapes = prepareWallEraseShapes(visibleWalls);
  const emitters = buildLavaEmitters(map);

  const overlay = document.createElement('canvas');
  overlay.width = width;
  overlay.height = height;
  const octx = overlay.getContext('2d');
  const mask = hasLethal ? buildLethalMaskCanvas(map, width, height, k, ox, oy) : null;
  // 动画层可见区域：与静态底图羽化范围一致地向内收缩
  const insetCells = Math.min(edgeFeatherCells, viewW * 0.25, viewH * 0.25);

  const renderAt = (timeSec: number): void => {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(baseCanvas, 0, 0);

    if (hasLethal && octx && mask) {
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.globalAlpha = 1;
      octx.globalCompositeOperation = 'source-over';
      octx.filter = 'none';
      octx.clearRect(0, 0, width, height);
      octx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
      octx.save();
      octx.beginPath();
      octx.rect(ox + insetCells, oy + insetCells, viewW - insetCells * 2, viewH - insetCells * 2);
      octx.clip();
      for (let i = 0; i < map.terrains.length; i += 1) {
        const t = map.terrains[i];
        const info = infoByShape.get(t);
        if (info) {
          octx.globalCompositeOperation = 'source-over';
          drawAnimatedLethal(octx, info, timeSec, tileCells);
        } else if (eraseFlags[i]) {
          eraseTerrainShape(octx, t);
        }
      }
      eraseWallsShape(octx, visibleWalls, wallEraseShapes);
      eraseBorderShape(octx, map);
      octx.restore();
      // 羽化边缘遮罩
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.globalCompositeOperation = 'destination-in';
      octx.drawImage(mask, 0, 0);
      octx.globalCompositeOperation = 'source-over';
      ctx.drawImage(overlay, 0, 0);
    }

    // 岩浆喷发（顶层：熔泡、闪光、冲击环、熔滴与火星）
    if (emitters.length > 0) {
      ctx.save();
      ctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
      ctx.beginPath();
      ctx.rect(ox, oy, viewW, viewH);
      ctx.clip();
      drawLavaEruptions(ctx, emitters, timeSec);
      ctx.restore();
    }

    // 顶部层：地标虚线框 / 视口外框 / 出生点徽标
    ctx.save();
    ctx.setTransform(k, 0, 0, k, -ox * k, -oy * k);
    ctx.beginPath();
    ctx.rect(ox, oy, viewW, viewH);
    ctx.clip();
    if (restOpts.landmarks) drawTexturedLandmarks(ctx, map);
    if (restOpts.frame) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 0.14;
      ctx.strokeRect(ox + 0.07, oy + 0.07, viewW - 0.14, viewH - 0.14);
    }
    ctx.restore();
    if (restOpts.spawns) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate(-ox * k, -oy * k);
      drawTexturedSpawns(ctx, map, k);
      ctx.restore();
    }

  };

  let stopped = false;
  let raf = 0;
  let lastPaint = Number.NEGATIVE_INFINITY;
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const frameInterval = 1000 / Math.max(10, Math.min(60, restOpts.fps ?? 20));
  const tick = (now: number): void => {
    if (stopped) return;
    if (now - lastPaint >= frameInterval) {
      lastPaint = now;
      renderAt(((now - start) / 1000) * speed);
    }
    raf = requestAnimationFrame(tick);
  };
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderAt(0.6);
  if (!reduceMotion && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);

  return {
    stop(): void {
      stopped = true;
      if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    },
    renderAt,
  };
}
