import {
  type LandmarkRegion,
  type MapState,
  type MapWall,
  type Point,
  type TerrainShape,
  type Tool,
  buildVisionOccluders,
  clamp,
  dist,
  getTerrainAtPoint,
  getTerrainOutlinePoints,
  isInsideWorld,
  isLethalAtPoint,
  raycastVisionDistance,
  terrainShapeContains,
  wallSignedDistance,
  BORDER_THICKNESS,
  type VisionOccluderCache,
} from './mapModel';
import {
  type WallSpec,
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
  WALL_ROCK,
  getBiomePalette,
  getTerrainSpec,
  getWallSpec,
} from './mapTerrain';

const TAU = Math.PI * 2;

export interface RenderOptions {
  map: MapState;
  tool: Tool;
  wallId: number;
  terrainId: number;
  wallThickness: number;
  terrainBrushWidth: number;
  rulerVisible: boolean;
  hover: Point | null;
  cellCssPx: number;
  wallDrawStart?: Point | null;
  terrainStroke?: Point[] | null;
  landmarkDraft?: { x: number; y: number; w: number; h: number } | null;
  landmarkDraftName?: string;
  highlightWallId?: string | null;
  highlightTerrainId?: string | null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function hash01(i: number, seed: number): number {
  let h = (i * 374761393 + seed * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function stringSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/* ───────────────────────── 连续样条路径追踪 ───────────────────────── */

function traceClosedSpline(ctx: CanvasRenderingContext2D, pts: readonly Point[]): void {
  const n = pts.length;
  if (n < 3) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
  }
  ctx.closePath();
}

function traceOpenSpline(ctx: CanvasRenderingContext2D, pts: readonly Point[]): void {
  const n = pts.length;
  if (n === 0) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  if (n === 1) return;
  if (n === 2) {
    ctx.lineTo(pts[1].x, pts[1].y);
    return;
  }
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2.x, p2.y);
  }
}

function traceRoundedRectLocal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

export function traceClosedTerrainPath(ctx: CanvasRenderingContext2D, shape: TerrainShape): void {
  ctx.beginPath();
  switch (shape.kind) {
    case 'ellipse':
      ctx.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, ((shape.rotationDeg ?? 0) * Math.PI) / 180, 0, TAU);
      break;
    case 'blob':
      traceClosedSpline(ctx, shape.points);
      break;
    case 'rect': {
      const cx = shape.x + shape.w / 2;
      const cy = shape.y + shape.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((shape.rotationDeg ?? 0) * Math.PI) / 180);
      traceRoundedRectLocal(ctx, -shape.w / 2, -shape.h / 2, shape.w, shape.h, shape.radius ?? 2);
      ctx.restore();
      break;
    }
    case 'ring': {
      const rot = ((shape.rotationDeg ?? 0) * Math.PI) / 180;
      ctx.moveTo(shape.cx + shape.rxOuter * Math.cos(rot), shape.cy + shape.rxOuter * Math.sin(rot));
      ctx.ellipse(shape.cx, shape.cy, shape.rxOuter, shape.ryOuter, rot, 0, TAU, false);
      ctx.moveTo(shape.cx + shape.rxInner * Math.cos(rot), shape.cy + shape.rxInner * Math.sin(rot));
      ctx.ellipse(shape.cx, shape.cy, shape.rxInner, shape.ryInner, rot, 0, TAU, true);
      break;
    }
    case 'path':
      break;
  }
}

export function traceRibbonPath(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath();
  traceOpenSpline(ctx, points);
}

/* ───────────────────────── 地形绘制（连续色带与树冠） ───────────────────────── */

export function interiorScatterPoints(shape: TerrainShape, spacing: number, seed: number): Point[] {
  const outline = getTerrainOutlinePoints(shape, 6);
  if (outline.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of outline) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const out: Point[] = [];
  let idx = 0;
  for (let y = minY; y <= maxY; y += spacing) {
    for (let x = minX; x <= maxX; x += spacing) {
      idx += 1;
      const px = x + (hash01(idx, seed) - 0.5) * spacing * 0.9;
      const py = y + (hash01(idx, seed + 91) - 0.5) * spacing * 0.9;
      if (terrainShapeContains(shape, px, py)) out.push({ x: px, y: py });
    }
  }
  out.sort((a, b) => a.y - b.y);
  return out;
}

function drawCanopyCluster(ctx: CanvasRenderingContext2D, shape: TerrainShape, isShrub: boolean): void {
  const seed = stringSeed(shape.id);
  const spacing = isShrub ? 1.65 : 2.25;
  const pts = interiorScatterPoints(shape, spacing, seed);

  ctx.save();
  if (shape.kind === 'path') {
    traceRibbonPath(ctx, shape.points);
    ctx.strokeStyle = isShrub ? 'rgba(43, 138, 62, 0.6)' : 'rgba(23, 77, 43, 0.55)';
    ctx.lineWidth = shape.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else {
    traceClosedTerrainPath(ctx, shape);
    ctx.fillStyle = isShrub ? 'rgba(43, 138, 62, 0.6)' : 'rgba(23, 77, 43, 0.55)';
    ctx.fill('evenodd');
  }

  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    const h1 = hash01(i + 3, seed);
    const r = isShrub ? 0.72 + h1 * 0.48 : 1.25 + h1 * 0.75;

    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fillStyle = isShrub ? (h1 > 0.5 ? '#2b8a3e' : '#257a37') : h1 > 0.55 ? '#1c6035' : '#17522d';
    ctx.fill();
    ctx.lineWidth = 0.1;
    ctx.strokeStyle = isShrub ? 'rgba(15, 62, 26, 0.6)' : 'rgba(8, 38, 20, 0.75)';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(p.x - r * 0.12, p.y - r * 0.14, r * 0.66, Math.PI * 1.05, Math.PI * 1.85);
    ctx.strokeStyle = isShrub ? 'rgba(134, 239, 172, 0.28)' : 'rgba(74, 222, 128, 0.28)';
    ctx.lineWidth = 0.16;
    ctx.stroke();
  }
  ctx.restore();
}

function drawTerrainShape(ctx: CanvasRenderingContext2D, shape: TerrainShape, groundColor: string): void {
  const t = shape.terrainId;
  const spec = getTerrainSpec(t);
  ctx.save();

  if (t === T_TREES) {
    drawCanopyCluster(ctx, shape, false);
    ctx.restore();
    return;
  }
  if (t === T_SHRUB) {
    drawCanopyCluster(ctx, shape, true);
    ctx.restore();
    return;
  }

  const isRibbon = shape.kind === 'path';
  const paint = (lineWidth: number, color: string): void => {
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (isRibbon) {
      traceRibbonPath(ctx, shape.points);
      ctx.stroke();
    } else {
      traceClosedTerrainPath(ctx, shape);
      ctx.fill('evenodd');
    }
  };
  const strokeOutline = (lineWidth: number, color: string, dash: number[] = []): void => {
    ctx.setLineDash(dash);
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (isRibbon) traceRibbonPath(ctx, shape.points);
    else traceClosedTerrainPath(ctx, shape);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  switch (t) {
    case T_RIVER:
      paint(shape.kind === 'path' ? shape.width + 0.8 : 0, 'rgba(12, 74, 122, 0.45)');
      paint(shape.kind === 'path' ? shape.width : 0, '#1d78c4');
      if (isRibbon) {
        paint(shape.width * 0.62, 'rgba(56, 189, 248, 0.14)');
        strokeOutline(0.16, 'rgba(186, 230, 253, 0.55)', [1.6, 2.4]);
      } else {
        strokeOutline(0.25, 'rgba(125, 211, 252, 0.55)');
      }
      break;

    case T_LAVA:
      ctx.shadowColor = 'rgba(255, 90, 20, 0.55)';
      ctx.shadowBlur = 16;
      paint(shape.kind === 'path' ? shape.width + 0.7 : 0, '#7c2410');
      ctx.shadowBlur = 0;
      paint(shape.kind === 'path' ? shape.width : 0, '#e8441c');
      if (isRibbon) {
        paint(shape.width * 0.42, 'rgba(255, 190, 11, 0.42)');
        strokeOutline(0.2, 'rgba(255, 230, 120, 0.6)', [1.1, 2.8]);
      } else {
        strokeOutline(0.32, 'rgba(255, 190, 11, 0.65)');
      }
      break;

    case T_ROAD:
      paint(shape.kind === 'path' ? shape.width + 0.45 : 0, 'rgba(30, 41, 59, 0.55)');
      paint(shape.kind === 'path' ? shape.width : 0, '#475569');
      if (isRibbon) strokeOutline(0.16, 'rgba(226, 232, 240, 0.55)', [1.3, 1.3]);
      else strokeOutline(0.2, 'rgba(148, 163, 184, 0.5)');
      break;

    case T_BRIDGE:
      if (shape.kind === 'rect') {
        ctx.beginPath();
        const cx = shape.x + shape.w / 2;
        const cy = shape.y + shape.h / 2;
        ctx.translate(cx, cy);
        ctx.rotate(((shape.rotationDeg ?? 0) * Math.PI) / 180);
        traceRoundedRectLocal(ctx, -shape.w / 2, -shape.h / 2, shape.w, shape.h, shape.radius ?? 0.35);
        ctx.fillStyle = '#b08355';
        ctx.fill();
        ctx.lineWidth = 0.22;
        ctx.strokeStyle = '#3b2a1b';
        ctx.stroke();
        ctx.lineWidth = 0.09;
        ctx.strokeStyle = 'rgba(91, 62, 35, 0.55)';
        ctx.beginPath();
        const plankCount = Math.max(2, Math.floor(shape.w / 1.1));
        for (let i = 1; i < plankCount; i += 1) {
          const px = -shape.w / 2 + (shape.w * i) / plankCount;
          ctx.moveTo(px, -shape.h / 2 + 0.2);
          ctx.lineTo(px, shape.h / 2 - 0.2);
        }
        ctx.stroke();
        ctx.strokeStyle = 'rgba(243, 222, 187, 0.7)';
        ctx.lineWidth = 0.14;
        ctx.beginPath();
        ctx.moveTo(-shape.w / 2 + 0.15, -shape.h / 2 + 0.2);
        ctx.lineTo(shape.w / 2 - 0.15, -shape.h / 2 + 0.2);
        ctx.moveTo(-shape.w / 2 + 0.15, shape.h / 2 - 0.2);
        ctx.lineTo(shape.w / 2 - 0.15, shape.h / 2 - 0.2);
        ctx.stroke();
      } else {
        paint(0, '#b08355');
        strokeOutline(0.22, '#3b2a1b');
      }
      break;

    case T_SNOW:
      paint(0, spec.color);
      strokeOutline(0.4, 'rgba(125, 211, 252, 0.45)');
      if (isRibbon) paint(shape.width * 0.5, 'rgba(255, 255, 255, 0.5)');
      break;

    case T_ICE:
      paint(0, spec.color);
      strokeOutline(0.22, 'rgba(240, 253, 255, 0.75)');
      break;

    case T_GROUND:
      paint(0, groundColor);
      break;

    case T_GRASS:
      paint(0, 'rgba(67, 182, 73, 0.72)');
      strokeOutline(0.22, 'rgba(22, 101, 52, 0.25)');
      break;

    case T_SAND:
      paint(0, spec.color);
      strokeOutline(0.2, 'rgba(169, 130, 63, 0.32)');
      break;

    case T_MUD:
      paint(0, spec.color);
      strokeOutline(0.2, 'rgba(58, 42, 26, 0.35)');
      break;

    case T_RUBBLE:
      paint(0, 'rgba(139, 131, 123, 0.85)');
      strokeOutline(0.18, 'rgba(87, 80, 74, 0.35)');
      break;

    default:
      paint(0, groundColor);
      break;
  }

  ctx.restore();
}

function groundIsLight(map: MapState): boolean {
  const [r, g, b] = hexToRgb(getBiomePalette(map.biome).groundColor);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
}

function drawRulerOverlay(ctx: CanvasRenderingContext2D, map: MapState, cellCssPx: number): void {
  ctx.save();
  ctx.strokeStyle = groundIsLight(map) ? 'rgba(15, 23, 42, 0.1)' : 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 0.03;
  ctx.beginPath();
  for (let x = 10; x < map.width; x += 10) {
    ctx.moveTo(x, BORDER_THICKNESS);
    ctx.lineTo(x, map.height - BORDER_THICKNESS);
  }
  for (let y = 10; y < map.height; y += 10) {
    ctx.moveTo(BORDER_THICKNESS, y);
    ctx.lineTo(map.width - BORDER_THICKNESS, y);
  }
  ctx.stroke();

  const backPerCss = ctx.canvas.width / Math.max(1, map.width * cellCssPx);
  ctx.setTransform(backPerCss, 0, 0, backPerCss, 0, 0);
  ctx.font = '600 9px "Cascadia Code", Consolas, monospace';
  ctx.fillStyle = groundIsLight(map) ? 'rgba(15, 23, 42, 0.45)' : 'rgba(148, 163, 184, 0.5)';
  for (let x = 20; x < map.width - 4; x += 10) {
    ctx.fillText(String(x), x * cellCssPx - 6, (BORDER_THICKNESS + 1.8) * cellCssPx);
  }
  ctx.restore();
}

/* ───────────────────────── 连续墙体绘制 ───────────────────────── */

function drawWallGeometry(ctx: CanvasRenderingContext2D, wall: MapWall, extra: number): void {
  ctx.beginPath();
  switch (wall.shape) {
    case 'capsule':
      ctx.moveTo(wall.x1, wall.y1);
      ctx.lineTo(wall.x2, wall.y2);
      ctx.lineWidth = wall.thickness + extra;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      break;
    case 'circle':
      ctx.arc(wall.x, wall.y, wall.radius + extra / 2, 0, TAU);
      ctx.fill();
      break;
    case 'rect': {
      const cx = wall.x + wall.w / 2;
      const cy = wall.y + wall.h / 2;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(((wall.rotationDeg ?? 0) * Math.PI) / 180);
      traceRoundedRectLocal(ctx, -wall.w / 2, -wall.h / 2, wall.w, wall.h, (wall.cornerRadius ?? 0.2) + extra / 2);
      ctx.fill();
      ctx.restore();
      break;
    }
  }
}

function drawWallCenterAccent(ctx: CanvasRenderingContext2D, wall: MapWall, spec: WallSpec): void {
  ctx.save();
  ctx.setLineDash([]);
  if (wall.shape === 'capsule') {
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(wall.x1, wall.y1);
    ctx.lineTo(wall.x2, wall.y2);
    if (!spec.destructible) {
      ctx.lineWidth = Math.max(0.1, wall.thickness * 0.28);
      ctx.strokeStyle = spec.id === WALL_ROCK ? 'rgba(226, 232, 240, 0.3)' : 'rgba(255, 255, 255, 0.4)';
      ctx.stroke();
    } else {
      ctx.setLineDash([0.7, 0.5]);
      ctx.lineWidth = Math.min(0.24, wall.thickness * 0.3);
      ctx.strokeStyle = spec.accentColor;
      ctx.globalAlpha = 0.85;
      ctx.stroke();
    }
  } else if (wall.shape === 'circle') {
    ctx.beginPath();
    ctx.arc(wall.x - wall.radius * 0.14, wall.y - wall.radius * 0.14, wall.radius * 0.62, 0, TAU);
    if (!spec.destructible) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
      ctx.lineWidth = 0.14;
      ctx.stroke();
    } else {
      ctx.setLineDash([0.45, 0.35]);
      ctx.strokeStyle = spec.accentColor;
      ctx.lineWidth = 0.12;
      ctx.stroke();
    }
  } else {
    const cx = wall.x + wall.w / 2;
    const cy = wall.y + wall.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate(((wall.rotationDeg ?? 0) * Math.PI) / 180);
    if (!spec.destructible) {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
      ctx.lineWidth = 0.1;
      ctx.strokeRect(-wall.w / 2 + 0.22, -wall.h / 2 + 0.22, wall.w - 0.44, wall.h - 0.44);
    } else {
      ctx.setLineDash([0.55, 0.45]);
      ctx.strokeStyle = spec.accentColor;
      ctx.lineWidth = 0.12;
      ctx.strokeRect(-wall.w / 2 + 0.2, -wall.h / 2 + 0.2, wall.w - 0.4, wall.h - 0.4);
    }
  }
  ctx.restore();
}

function drawWallsLayer(ctx: CanvasRenderingContext2D, map: MapState): void {
  const groups = new Map<number, MapWall[]>();
  for (const w of map.walls) {
    const list = groups.get(w.wallId) ?? [];
    list.push(w);
    groups.set(w.wallId, list);
  }

  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#1e293b';
  for (const w of map.walls) {
    if (!getWallSpec(w.wallId)?.destructible) drawWallGeometry(ctx, w, 0.32);
  }
  ctx.strokeStyle = '#3f2a1d';
  ctx.fillStyle = '#3f2a1d';
  for (const w of map.walls) {
    if (getWallSpec(w.wallId)?.destructible) drawWallGeometry(ctx, w, 0.16);
  }

  for (const [wallId, list] of groups) {
    const spec = getWallSpec(wallId) ?? getWallSpec(WALL_ROCK)!;
    ctx.fillStyle = spec.color;
    ctx.strokeStyle = spec.color;
    for (const w of list) drawWallGeometry(ctx, w, 0);
    for (const w of list) drawWallCenterAccent(ctx, w, spec);
  }

  if (getBiomePalette(map.biome).neonGlow) {
    for (const w of map.walls) {
      const spec = getWallSpec(w.wallId);
      ctx.save();
      if (w.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(w.x, w.y, w.radius + 0.16, 0, TAU);
        ctx.strokeStyle = spec?.destructible ? 'rgba(244, 114, 182, 0.55)' : 'rgba(34, 211, 238, 0.65)';
        ctx.lineWidth = 0.08;
        ctx.stroke();
      } else if (w.shape === 'capsule') {
        ctx.beginPath();
        ctx.moveTo(w.x1, w.y1);
        ctx.lineTo(w.x2, w.y2);
        ctx.lineWidth = w.thickness + 0.26;
        ctx.strokeStyle = spec?.destructible ? 'rgba(244, 114, 182, 0.2)' : 'rgba(34, 211, 238, 0.24)';
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

function drawContinuousBorder(ctx: CanvasRenderingContext2D, map: MapState): void {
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

/* ───────────────────────── 屏幕像素层：标注框线、标签与出生点 ───────────────────────── */

function landmarkColor(lm: LandmarkRegion): string {
  if (lm.color) return lm.color;
  if (lm.kind === 'landmark') return '#fbbf24';
  if (lm.kind === 'building-group') return '#38bdf8';
  return '#a78bfa';
}

function drawLandmarkOutlines(ctx: CanvasRenderingContext2D, map: MapState, cellCssPx: number): void {
  const backPerCss = ctx.canvas.width / Math.max(1, map.width * cellCssPx);
  ctx.save();
  ctx.setTransform(backPerCss, 0, 0, backPerCss, 0, 0);
  for (const lm of map.landmarks) {
    const c = landmarkColor(lm);
    const px = lm.x * cellCssPx;
    const py = lm.y * cellCssPx;
    const pw = lm.w * cellCssPx;
    const ph = lm.h * cellCssPx;
    ctx.fillStyle = withAlpha(c, 0.045);
    ctx.beginPath();
    ctx.roundRect(px, py, pw, ph, 7);
    ctx.fill();
    ctx.strokeStyle = withAlpha(c, 0.85);
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function drawSpawns(ctx: CanvasRenderingContext2D, map: MapState, cellCssPx: number): void {
  const backPerCss = ctx.canvas.width / Math.max(1, map.width * cellCssPx);
  ctx.save();
  ctx.setTransform(backPerCss, 0, 0, backPerCss, 0, 0);
  const r = Math.min(18, Math.max(6.5, cellCssPx * 0.38));
  const badge = (p: Point | null, label: 'P' | 'E', color: string, glow: string): void => {
    if (!p) return;
    const cx = p.x * cellCssPx;
    const cy = p.y * cellCssPx;
    ctx.save();
    ctx.shadowColor = glow;
    ctx.shadowBlur = 10;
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
    ctx.shadowBlur = 0;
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
  badge(map.player, 'P', '#38bdf8', 'rgba(56, 189, 248, 0.85)');
  badge(map.enemy, 'E', '#fb7185', 'rgba(251, 113, 133, 0.85)');
  ctx.restore();
}

export interface VisibleWorldRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  color: string,
  label: string,
  tag: string,
  maxTextW: number,
): number {
  ctx.save();
  ctx.font = '600 11px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  const full = tag ? `${tag} · ${label}` : label;
  let text = full;
  while (text.length > 4 && ctx.measureText(text).width > maxTextW) text = text.slice(0, -2);
  if (text !== full && !text.endsWith('…')) text = `${text.slice(0, -1)}…`;
  const w = ctx.measureText(text).width + 14;
  ctx.fillStyle = 'rgba(7, 13, 25, 0.9)';
  ctx.beginPath();
  ctx.roundRect(bx, by, w, 19, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(bx, by, 3, 19);
  ctx.fillStyle = '#f1f5f9';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, bx + 7, by + 10);
  ctx.restore();
  return w;
}

export function renderLandmarkLabels(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  cellCssPx: number,
  visible: VisibleWorldRect,
): void {
  const backPerCss = ctx.canvas.width / Math.max(1, map.width * cellCssPx);
  ctx.save();
  ctx.setTransform(backPerCss, 0, 0, backPerCss, 0, 0);

  const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
  const sorted = [...map.landmarks].sort((a, b) => b.w * b.h - a.w * a.h);
  for (const lm of sorted) {
    const ix0 = Math.max(lm.x, visible.x0 + 0.4);
    const iy0 = Math.max(lm.y, visible.y0 + 0.7);
    const ix1 = Math.min(lm.x + lm.w, visible.x1 - 1.2);
    const iy1 = Math.min(lm.y + lm.h, visible.y1 - 0.6);
    if (ix1 - ix0 < 4 || iy1 - iy0 < 1.5) continue;

    const tag = lm.kind === 'landmark' ? '地标' : lm.kind === 'building-group' ? '建筑组' : '区域';
    ctx.font = '600 11px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
    const approxW = Math.min(290, ctx.measureText(`${tag} · ${lm.name}`).width + 14);
    const bx = ix0 * cellCssPx;
    let by = iy0 * cellCssPx;
    const maxY = visible.y1 * cellCssPx - 24;
    const minY = visible.y0 * cellCssPx + 4;
    let guard = 0;
    while (guard < 14) {
      const box = { x: bx, y: by, w: approxW, h: 19 };
      const hit = placed.some(
        (p) => box.x < p.x + p.w - 2 && box.x + box.w > p.x + 2 && box.y < p.y + p.h - 1 && box.y + box.h > p.y + 1,
      );
      if (!hit) break;
      by += 22;
      if (by > maxY) by = minY + (guard % 3) * 2;
      guard += 1;
    }
    placed.push({ x: bx, y: by, w: approxW, h: 19 });
    drawBadge(ctx, bx, by, landmarkColor(lm), lm.name, tag, 275);
  }
  ctx.restore();
}

/* ───────────────────────── 基础层与悬停预览 ───────────────────────── */

export function renderMapBase(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  rulerVisible: boolean,
  cellCssPx = 32,
  borderVisible = true,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(
    ctx.canvas.width / map.width,
    0,
    0,
    ctx.canvas.height / map.height,
    0,
    0,
  );

  const palette = getBiomePalette(map.biome);
  const grad = ctx.createLinearGradient(0, 0, map.width, map.height);
  grad.addColorStop(0, palette.groundColor);
  grad.addColorStop(1, palette.groundAltColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, map.width, map.height);

  for (const t of map.terrains) drawTerrainShape(ctx, t, palette.groundColor);
  drawWallsLayer(ctx, map);
  // 战斗内不画外边界线：边界由物理空气墙承担（编辑器 / 预览默认仍绘制）
  if (borderVisible) drawContinuousBorder(ctx, map);

  if (rulerVisible) drawRulerOverlay(ctx, map, cellCssPx);

  drawLandmarkOutlines(ctx, map, cellCssPx);
  drawSpawns(ctx, map, cellCssPx);
}

function drawWorldCircleOutline(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  p: Point,
  radius: number,
  fill: string,
  stroke: string,
  dashed = false,
): void {
  ctx.save();
  ctx.setTransform(ctx.canvas.width / map.width, 0, 0, ctx.canvas.height / map.height, 0, 0);
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  if (dashed) ctx.setLineDash([0.4, 0.35]);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 0.08;
  ctx.stroke();
  ctx.restore();
}

function drawSegmentPreview(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  a: Point,
  b: Point,
  thickness: number,
  color: string,
): void {
  ctx.save();
  ctx.setTransform(ctx.canvas.width / map.width, 0, 0, ctx.canvas.height / map.height, 0, 0);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.lineWidth = thickness;
  ctx.strokeStyle = withAlpha(color, 0.62);
  ctx.stroke();
  ctx.restore();
}

export function canPlaceWallShapeAt(map: MapState, points: Point[], thickness: number): boolean {
  const samples = [...points];
  if (points.length === 2) {
    samples.push({ x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 });
  }
  for (const p of samples) {
    if (!isInsideWorld(map, p.x, p.y, BORDER_THICKNESS * 0.6)) return false;
    if (isLethalAtPoint(map, p.x, p.y)) return false;
    if (map.player && dist(p.x, p.y, map.player.x, map.player.y) < thickness / 2 + 1.1) return false;
    if (map.enemy && dist(p.x, p.y, map.enemy.x, map.enemy.y) < thickness / 2 + 1.1) return false;
  }
  return true;
}

export function renderHoverPreview(ctx: CanvasRenderingContext2D, options: RenderOptions): void {
  const { map, tool, hover, cellCssPx } = options;

  if (options.highlightWallId || options.highlightTerrainId) {
    ctx.save();
    ctx.setTransform(ctx.canvas.width / map.width, 0, 0, ctx.canvas.height / map.height, 0, 0);
    if (options.highlightWallId) {
      const w = map.walls.find((item) => item.id === options.highlightWallId);
      if (w) {
        ctx.strokeStyle = '#fb7185';
        if (w.shape === 'capsule') {
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(w.x1, w.y1);
          ctx.lineTo(w.x2, w.y2);
          ctx.lineWidth = w.thickness + 0.4;
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.35)';
          ctx.stroke();
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = w.thickness + 0.15;
          ctx.setLineDash([0.6, 0.4]);
          ctx.stroke();
        } else if (w.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(w.x, w.y, w.radius + 0.2, 0, TAU);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.28)';
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.translate(w.x + w.w / 2, w.y + w.h / 2);
          ctx.rotate(((w.rotationDeg ?? 0) * Math.PI) / 180);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.28)';
          ctx.fillRect(-w.w / 2, -w.h / 2, w.w, w.h);
          ctx.strokeRect(-w.w / 2 - 0.1, -w.h / 2 - 0.1, w.w + 0.2, w.h + 0.2);
        }
      }
    }
    if (options.highlightTerrainId) {
      const t = map.terrains.find((item) => item.id === options.highlightTerrainId);
      if (t) {
        if (t.kind === 'path') {
          traceRibbonPath(ctx, t.points);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.lineWidth = t.width;
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.42)';
          ctx.stroke();
          ctx.lineWidth = t.width + 0.4;
          ctx.strokeStyle = '#fb7185';
          ctx.setLineDash([0.7, 0.5]);
          ctx.stroke();
        } else {
          traceClosedTerrainPath(ctx, t);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.32)';
          ctx.fill('evenodd');
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 0.18;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  if (!hover) return;
  if (!isInsideWorld(map, hover.x, hover.y, 0)) {
    drawWorldCircleOutline(ctx, map, hover, 0.9, 'rgba(251,113,133,0.25)', '#fb7185');
    return;
  }

  if (tool === 'wall') {
    const spec = getWallSpec(options.wallId) ?? getWallSpec(WALL_ROCK)!;
    if (options.wallDrawStart) {
      const ok = canPlaceWallShapeAt(map, [options.wallDrawStart, hover], options.wallThickness);
      drawSegmentPreview(
        ctx,
        map,
        options.wallDrawStart,
        hover,
        options.wallThickness,
        ok ? spec.color : '#fb7185',
      );
      ctx.save();
      ctx.setTransform(
        ctx.canvas.width / Math.max(1, map.width * cellCssPx),
        0,
        0,
        ctx.canvas.height / Math.max(1, map.width * cellCssPx),
        0,
        0,
      );
      const label = `墙长 ${dist(options.wallDrawStart.x, options.wallDrawStart.y, hover.x, hover.y).toFixed(1)} 格 · 厚 ${options.wallThickness.toFixed(1)}`;
      drawBadge(ctx, hover.x * cellCssPx + 14, hover.y * cellCssPx - 26, ok ? spec.color : '#fb7185', label, '', 300);
      ctx.restore();
    } else {
      const ok = canPlaceWallShapeAt(map, [hover], options.wallThickness);
      drawWorldCircleOutline(
        ctx,
        map,
        hover,
        options.wallThickness,
        ok ? withAlpha(spec.color, 0.5) : 'rgba(251,113,133,0.3)',
        ok ? '#ffffff' : '#fb7185',
        spec.destructible,
      );
    }
    return;
  }

  if (tool === 'terrain') {
    const tSpec = getTerrainSpec(options.terrainId);
    if (options.terrainStroke && options.terrainStroke.length > 0) {
      const pts =
        options.terrainStroke.length === 1
          ? [options.terrainStroke[0], { ...options.terrainStroke[0] }]
          : options.terrainStroke;
      ctx.save();
      ctx.setTransform(ctx.canvas.width / map.width, 0, 0, ctx.canvas.height / map.height, 0, 0);
      traceRibbonPath(ctx, pts);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = options.terrainBrushWidth;
      ctx.strokeStyle = withAlpha(tSpec.color, 0.55);
      ctx.stroke();
      ctx.restore();
    } else {
      drawWorldCircleOutline(
        ctx,
        map,
        hover,
        options.terrainBrushWidth / 2,
        withAlpha(tSpec.color, 0.4),
        tSpec.lethalToTank ? '#fde047' : '#ffffff',
      );
    }
    return;
  }

  if (tool === 'player' || tool === 'enemy') {
    const bad = isLethalAtPoint(map, hover.x, hover.y) || map.walls.some((w) => wallSignedDistance(w, hover.x, hover.y) < 0.3);
    const color = bad ? '#fb7185' : tool === 'player' ? '#38bdf8' : '#fb7185';
    drawWorldCircleOutline(ctx, map, hover, 1.1, withAlpha(color, 0.22), color);
    return;
  }

  if (tool === 'erase') {
    if (!options.highlightWallId && !options.highlightTerrainId) {
      drawWorldCircleOutline(ctx, map, hover, 0.7, 'rgba(251,113,133,0.12)', '#fb7185', true);
    }
    return;
  }

  if (tool === 'landmark') {
    if (options.landmarkDraft) {
      ctx.save();
      ctx.setTransform(
        ctx.canvas.width / Math.max(1, map.width * cellCssPx),
        0,
        0,
        ctx.canvas.height / Math.max(1, map.width * cellCssPx),
        0,
        0,
      );
      const d = options.landmarkDraft;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(d.x * cellCssPx, d.y * cellCssPx, d.w * cellCssPx, d.h * cellCssPx);
      ctx.setLineDash([]);
      drawBadge(
        ctx,
        d.x * cellCssPx,
        d.y * cellCssPx - 24,
        '#38bdf8',
        `${options.landmarkDraftName || '新区域'}（${d.w.toFixed(1)}×${d.h.toFixed(1)} 格）`,
        '',
        320,
      );
      ctx.restore();
    } else {
      drawWorldCircleOutline(ctx, map, hover, 0.55, 'rgba(56,189,248,0.18)', '#38bdf8');
    }
  }
}

/* ───────────────────────── 连续视线遮挡模拟（雪缩屏幕视野） ───────────────────────── */

let occluderCacheRef: { walls: MapWall[]; terrains: TerrainShape[]; cache: VisionOccluderCache } | null = null;

function getOccluders(map: MapState): VisionOccluderCache {
  if (
    occluderCacheRef &&
    occluderCacheRef.walls === map.walls &&
    occluderCacheRef.terrains === map.terrains
  ) {
    return occluderCacheRef.cache;
  }
  const cache = buildVisionOccluders(map);
  occluderCacheRef = { walls: map.walls, terrains: map.terrains, cache };
  return cache;
}

export function computeVisionRadius(map: MapState, origin: Point): { radius: number; base: number; terrainMult: number } {
  const base = map.baseVisionRadius || getBiomePalette(map.biome).baseVisionRadius;
  const terrainId = getTerrainAtPoint(map, origin.x, origin.y);
  const mult = getTerrainSpec(terrainId).screenVisionMultiplier;
  return { radius: base * mult, base, terrainMult: mult };
}

export function computeVisionPolygon(map: MapState, origin: Point, radius: number): Point[] {
  const occluders = getOccluders(map);
  const ox = origin.x;
  const oy = origin.y;

  const angles: number[] = [];
  for (let i = 0; i < 160; i += 1) angles.push((i / 160) * TAU - Math.PI);

  for (const seg of occluders.segments) {
    for (const [cx, cy] of [
      [seg[0], seg[1]],
      [seg[2], seg[3]],
    ]) {
      const d = Math.hypot(cx - ox, cy - oy);
      if (d > radius + 2 || d < 1e-4) continue;
      const a = Math.atan2(cy - oy, cx - ox);
      angles.push(a - 0.0004, a, a + 0.0004);
    }
  }
  angles.sort((a, b) => a - b);

  const pts: Point[] = [];
  for (const a of angles) {
    const d = raycastVisionDistance(map, ox, oy, a, radius, occluders);
    pts.push({ x: ox + Math.cos(a) * d, y: oy + Math.sin(a) * d });
  }
  return pts;
}

export function renderVisionOverlay(
  ctx: CanvasRenderingContext2D,
  map: MapState,
  origin: Point | null,
  cellCssPx: number,
): void {
  if (!origin) return;
  if (!isInsideWorld(map, origin.x, origin.y)) return;

  const info = computeVisionRadius(map, origin);
  const poly = computeVisionPolygon(map, origin, info.radius);
  if (poly.length < 3) return;

  const palette = getBiomePalette(map.biome);
  const sx = ctx.canvas.width / map.width;
  const sy = ctx.canvas.height / map.height;
  const backPerCss = ctx.canvas.width / Math.max(1, map.width * cellCssPx);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath();
  ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.moveTo(poly[0].x * sx, poly[0].y * sy);
  for (let i = 1; i < poly.length; i += 1) ctx.lineTo(poly[i].x * sx, poly[i].y * sy);
  ctx.closePath();
  ctx.fillStyle = palette.fogColor;
  ctx.fill('evenodd');

  ctx.beginPath();
  ctx.moveTo(poly[0].x * sx, poly[0].y * sy);
  for (let i = 1; i < poly.length; i += 1) ctx.lineTo(poly[i].x * sx, poly[i].y * sy);
  ctx.closePath();
  ctx.strokeStyle = palette.accentColor;
  ctx.lineWidth = 1.8 * backPerCss;
  ctx.stroke();

  ctx.setTransform(backPerCss, 0, 0, backPerCss, 0, 0);
  const px = origin.x * cellCssPx;
  const py = origin.y * cellCssPx;
  ctx.beginPath();
  ctx.arc(px, py, 4.5, 0, TAU);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0ea5e9';
  ctx.stroke();

  const onSnow = info.terrainMult < 1;
  const text = `屏幕视野半径：${info.radius.toFixed(1)} 格${onSnow ? `（基础 ${info.base} × 雪 ${info.terrainMult}）` : `（基础 ${info.base}）`}`;
  drawBadge(
    ctx,
    clamp(px - 130, 6, map.width * cellCssPx - 320),
    Math.max(6, py - info.radius * cellCssPx - 28),
    onSnow ? '#7dd3fc' : palette.accentColor,
    text,
    '',
    500,
  );

  ctx.restore();
}
