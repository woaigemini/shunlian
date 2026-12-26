import {
  type BiomeId,
  getBiomePalette,
  getTerrainSpec,
  getWallSpec,
  isBiomeId,
  TERRAIN_SPECS,
  T_GROUND,
  WALL_SPECS,
} from './mapTerrain';

/**
 * 连续向量地图数据模型与几何算法（非格子网格）
 *
 * 【核心概念】
 * - 地图是连续二维平面，坐标单位为「格」（浮点坐标，与武器射程、车长、碰撞半径同尺度），无格子索引、无 cell 数组。
 * - 地形：连续几何区域（椭圆、平滑闭合样条 blob、圆角旋转矩形、平滑曲线带 path、椭圆环带 ring），
 *   按数组顺序叠加，后面的地形覆盖前面的地形（因此桥梁 path/rect 画在河流之上即可安全通行）。
 * - 墙体：连续墙段——胶囊线段（两点 + 厚度，圆头相接自然连成一体）、圆形岩石/立柱、旋转圆角墙板。
 * - 外边界：四周连续的不可摧毁边界墙（厚度 BORDER_THICKNESS），不再逐格围边。
 *
 * 【物理尺度（与战斗单位一致）】
 * - 车体碰撞半径约 0.78 格；连续通行净空判定默认按半径 0.85 格校核，保证重坦也能安全通过。
 * - 子弹直线匀速飞行、撞墙即销毁（绝不反弹）；地形均不挡子弹，只有墙与边界墙挡子弹。
 */

export type Tool = 'wall' | 'terrain' | 'erase' | 'player' | 'enemy' | 'landmark';
export type LandmarkKind = 'landmark' | 'building-group' | 'zone';

export interface Point {
  x: number;
  y: number;
}

export interface LandmarkRegion {
  id: string;
  name: string;
  kind: LandmarkKind;
  x: number;
  y: number;
  w: number;
  h: number;
  note: string;
  color?: string;
}

export type TerrainGeometry =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; rotationDeg?: number }
  | { kind: 'blob'; points: Point[] }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; radius?: number; rotationDeg?: number }
  | { kind: 'path'; points: Point[]; width: number }
  | {
      kind: 'ring';
      cx: number;
      cy: number;
      rxOuter: number;
      ryOuter: number;
      rxInner: number;
      ryInner: number;
      rotationDeg?: number;
    };

export type TerrainShape = {
  id: string;
  terrainId: number;
} & TerrainGeometry;

export type WallGeometry =
  | { shape: 'capsule'; x1: number; y1: number; x2: number; y2: number; thickness: number }
  | { shape: 'circle'; x: number; y: number; radius: number }
  | { shape: 'rect'; x: number; y: number; w: number; h: number; rotationDeg?: number; cornerRadius?: number };

/** 阵营标识：与基地 / 整合版双方字面量一致（避免 mapModel 反向依赖上层模块） */
export type WallOwnerSide = 'player' | 'enemy';

export type MapWall = WallGeometry & {
  id: string;
  wallId: number;
  /**
   * 阵营专属墙体标记（特殊墙）：
   * - 带 ownerSide 的墙只阻挡「非本方」——对 ownerSide 己方的坦克、炮弹与视线完全放行（不参与碰撞 / 拦截 / 遮挡）；
   * - 缺省（undefined）为普通中立墙体，双方都阻挡，与既有地图墙体行为完全一致。
   */
  ownerSide?: WallOwnerSide;
};

/** 该墙是否阻挡指定阵营（forSide 缺省视为普通查询：所有墙都参与阻挡） */
export function wallBlocksSide(wall: MapWall, forSide?: WallOwnerSide): boolean {
  return forSide === undefined || wall.ownerSide === undefined || wall.ownerSide !== forSide;
}

export interface MapState {
  format: 'continuous';
  version: 3;
  id: string;
  name: string;
  biome: BiomeId;
  width: number;
  height: number;
  baseVisionRadius: number;
  terrains: TerrainShape[];
  walls: MapWall[];
  landmarks: LandmarkRegion[];
  player: Point | null;
  enemy: Point | null;
}

/** 连续外边界墙厚度（格），内外各占一半厚度 */
export const BORDER_THICKNESS = 1.6;
/** 默认战斗单位安全通行净空半径（格）：略大于车体碰撞半径 0.78 */
export const DEFAULT_CLEARANCE_RADIUS = 0.85;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/* ───────────────────────── Catmull-Rom 平滑曲线 ───────────────────────── */

function catmullRomScalar(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

const closedSplineCache = new WeakMap<Point[], Point[]>();
const openSplineCache = new WeakMap<Point[], Point[]>();

/** 闭合控制点的平滑闭合曲线采样（C1 连续，用于有机地形轮廓与碰撞） */
export function sampleClosedSpline(points: readonly Point[], segmentsPerSpan = 10): Point[] {
  if (points.length < 3) return points.map((p) => ({ ...p }));
  const key = points as Point[];
  const cached = closedSplineCache.get(key);
  if (cached) return cached;

  const out: Point[] = [];
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let s = 0; s < segmentsPerSpan; s += 1) {
      const t = s / segmentsPerSpan;
      out.push({
        x: catmullRomScalar(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRomScalar(p0.y, p1.y, p2.y, p3.y, t),
      });
    }
  }
  closedSplineCache.set(key, out);
  return out;
}

/** 开放控制点的平滑开放曲线采样（用于连续河流、道路、走廊带） */
export function sampleOpenSpline(points: readonly Point[], segmentsPerSpan = 10): Point[] {
  if (points.length < 3) return points.map((p) => ({ ...p }));
  const key = points as Point[];
  const cached = openSplineCache.get(key);
  if (cached) return cached;

  const out: Point[] = [];
  const n = points.length;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    for (let s = 0; s < segmentsPerSpan; s += 1) {
      const t = s / segmentsPerSpan;
      out.push({
        x: catmullRomScalar(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRomScalar(p0.y, p1.y, p2.y, p3.y, t),
      });
    }
  }
  out.push({ x: points[n - 1].x, y: points[n - 1].y });
  openSplineCache.set(key, out);
  return out;
}

/* ───────────────────────── 几何包含与距离（SDF） ───────────────────────── */

export function pointInPolygon(px: number, py: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distSqToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 > 1e-12 ? clamp((wx * vx + wy * vy) / len2, 0, 1) : 0;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return dx * dx + dy * dy;
}

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  return Math.sqrt(distSqToSegment(px, py, ax, ay, bx, by));
}

function rotateToLocal(dx: number, dy: number, rotationDeg: number): [number, number] {
  if (!rotationDeg) return [dx, dy];
  const rad = (-rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [dx * c - dy * s, dx * s + dy * c];
}

function ellipseContains(cx: number, cy: number, rx: number, ry: number, rotDeg: number, px: number, py: number): boolean {
  const [lx, ly] = rotateToLocal(px - cx, py - cy, rotDeg);
  return (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry) <= 1 + 1e-7;
}

/** 圆角矩形有符号距离（中心在原点局部坐标，负值在内部） */
function roundedRectSdf(lx: number, ly: number, hw: number, hh: number, r: number): number {
  const rr = clamp(r, 0, Math.min(hw, hh));
  const qx = Math.abs(lx) - (hw - rr);
  const qy = Math.abs(ly) - (hh - rr);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

export function terrainShapeContains(shape: TerrainShape, x: number, y: number): boolean {
  switch (shape.kind) {
    case 'ellipse':
      return ellipseContains(shape.cx, shape.cy, shape.rx, shape.ry, shape.rotationDeg ?? 0, x, y);
    case 'blob':
      return pointInPolygon(x, y, sampleClosedSpline(shape.points));
    case 'rect': {
      const cx = shape.x + shape.w / 2;
      const cy = shape.y + shape.h / 2;
      const [lx, ly] = rotateToLocal(x - cx, y - cy, shape.rotationDeg ?? 0);
      return roundedRectSdf(lx, ly, shape.w / 2, shape.h / 2, shape.radius ?? 1.5) <= 1e-6;
    }
    case 'path': {
      const pts = sampleOpenSpline(shape.points);
      const r2 = (shape.width / 2) * (shape.width / 2);
      for (let i = 0; i < pts.length - 1; i += 1) {
        if (distSqToSegment(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y) <= r2 + 1e-6) return true;
      }
      return false;
    }
    case 'ring': {
      const rot = shape.rotationDeg ?? 0;
      return (
        ellipseContains(shape.cx, shape.cy, shape.rxOuter, shape.ryOuter, rot, x, y) &&
        !ellipseContains(shape.cx, shape.cy, shape.rxInner, shape.ryInner, rot, x, y)
      );
    }
  }
}

/** 某点所在的地形 ID（按地形数组倒序取最上层覆盖者；无覆盖为基础地面） */
export function getTerrainAtPoint(map: MapState, x: number, y: number): number {
  for (let i = map.terrains.length - 1; i >= 0; i -= 1) {
    if (terrainShapeContains(map.terrains[i], x, y)) return map.terrains[i].terrainId;
  }
  return T_GROUND;
}

export function isLethalAtPoint(map: MapState, x: number, y: number): boolean {
  return getTerrainSpec(getTerrainAtPoint(map, x, y)).lethalToTank;
}

/** 墙体表面到某点的有符号距离（内部为负，外部为正，单位格） */
export function wallSignedDistance(wall: MapWall, x: number, y: number): number {
  switch (wall.shape) {
    case 'circle':
      return Math.hypot(x - wall.x, y - wall.y) - wall.radius;
    case 'capsule':
      return (
        distToSegment(x, y, wall.x1, wall.y1, wall.x2, wall.y2) - wall.thickness / 2
      );
    case 'rect': {
      const cx = wall.x + wall.w / 2;
      const cy = wall.y + wall.h / 2;
      const [lx, ly] = rotateToLocal(x - cx, y - cy, wall.rotationDeg ?? 0);
      return roundedRectSdf(lx, ly, wall.w / 2, wall.h / 2, wall.cornerRadius ?? 0.2);
    }
  }
}

export function isPointInWall(wall: MapWall, x: number, y: number): boolean {
  return wallSignedDistance(wall, x, y) <= 0;
}

export function isInsideWorld(map: MapState, x: number, y: number, clearance = 0): boolean {
  const m = BORDER_THICKNESS + clearance;
  return x >= m && y >= m && x <= map.width - m && y <= map.height - m;
}

/**
 * 连续可通行判定：在边界内、离所有墙不少于 clearance、不站在致命水面/岩浆上。
 * 传入 forSide 时忽略该阵营自己的专属墙（ownerSide === forSide 的墙不阻挡己方）。
 */
export function isPassableAt(
  map: MapState,
  x: number,
  y: number,
  clearance = DEFAULT_CLEARANCE_RADIUS,
  forSide?: WallOwnerSide,
): boolean {
  if (!isInsideWorld(map, x, y, clearance)) return false;
  for (const wall of map.walls) {
    if (!wallBlocksSide(wall, forSide)) continue;
    if (wallSignedDistance(wall, x, y) < clearance) return false;
  }
  if (isLethalAtPoint(map, x, y)) return false;
  return true;
}

/** 判断点附近是否被墙或致命地形阻塞（用于快速排斥） */
export function isPositionSafeForSpawn(map: MapState, p: Point): boolean {
  return isPassableAt(map, p.x, p.y, DEFAULT_CLEARANCE_RADIUS + 0.15);
}

export function findNearestPassablePoint(map: MapState, from: Point): Point {
  const clamped = {
    x: clamp(from.x, BORDER_THICKNESS + 2, map.width - BORDER_THICKNESS - 2),
    y: clamp(from.y, BORDER_THICKNESS + 2, map.height - BORDER_THICKNESS - 2),
  };
  if (isPassableAt(map, clamped.x, clamped.y, DEFAULT_CLEARANCE_RADIUS)) return clamped;

  for (let radius = 1; radius <= 60; radius += 1) {
    const steps = Math.max(16, radius * 6);
    for (let i = 0; i < steps; i += 1) {
      const a = (i / steps) * Math.PI * 2;
      const nx = clamped.x + Math.cos(a) * radius;
      const ny = clamped.y + Math.sin(a) * radius;
      if (isPassableAt(map, nx, ny, DEFAULT_CLEARANCE_RADIUS)) return { x: nx, y: ny };
    }
  }
  return clamped;
}

/* ───────────────────────── 线段相交（射线投射与连续弹道检测） ───────────────────────── */

export function segmentCircleT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  r: number,
): number | null {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return fx * fx + fy * fy <= r * r ? 0 : null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

/** 线段与（旋转）矩形最早交点 t ∈ [0,1]，不相交返回 null */
export function segmentRectT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  rotationDeg = 0,
): number | null {
  const rad = (-rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lax = (ax - cx) * cos - (ay - cy) * sin;
  const lay = (ax - cx) * sin + (ay - cy) * cos;
  const lbx = (bx - cx) * cos - (by - cy) * sin;
  const lby = (bx - cx) * sin + (by - cy) * cos;

  const dx = lbx - lax;
  const dy = lby - lay;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-12) {
    if (lax < -hw || lax > hw) return null;
  } else {
    let t1 = (-hw - lax) / dx;
    let t2 = (hw - lax) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-12) {
    if (lay < -hh || lay > hh) return null;
  } else {
    let t1 = (-hh - lay) / dy;
    let t2 = (hh - lay) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin >= 0 && tMin <= 1 ? tMin : null;
}

function segmentIntersectionT(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-12) return null;
  const qpX = cx - ax;
  const qpY = cy - ay;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return t;
  return null;
}

function segmentWallHitT(ax: number, ay: number, bx: number, by: number, wall: MapWall): number | null {
  switch (wall.shape) {
    case 'circle':
      return segmentCircleT(ax, ay, bx, by, wall.x, wall.y, wall.radius);
    case 'rect':
      return segmentRectT(
        ax,
        ay,
        bx,
        by,
        wall.x + wall.w / 2,
        wall.y + wall.h / 2,
        wall.w / 2,
        wall.h / 2,
        wall.rotationDeg ?? 0,
      );
    case 'capsule': {
      // 胶囊 = 中轴线段加半径：先求线段相交，再求两端圆与侧边偏移线段，取最小有效 t
      let best: number | null = null;
      const consider = (t: number | null): void => {
        if (t !== null && (best === null || t < best)) best = t;
      };
      consider(segmentIntersectionT(ax, ay, bx, by, wall.x1, wall.y1, wall.x2, wall.y2));
      consider(segmentCircleT(ax, ay, bx, by, wall.x1, wall.y1, wall.thickness / 2));
      consider(segmentCircleT(ax, ay, bx, by, wall.x2, wall.y2, wall.thickness / 2));

      const vx = wall.x2 - wall.x1;
      const vy = wall.y2 - wall.y1;
      const len = Math.hypot(vx, vy);
      if (len > 1e-6) {
        const nx = (-vy / len) * (wall.thickness / 2);
        const ny = (vx / len) * (wall.thickness / 2);
        consider(segmentIntersectionT(ax, ay, bx, by, wall.x1 + nx, wall.y1 + ny, wall.x2 + nx, wall.y2 + ny));
        consider(segmentIntersectionT(ax, ay, bx, by, wall.x1 - nx, wall.y1 - ny, wall.x2 - nx, wall.y2 - ny));
      }
      // 若线段起点已在胶囊内部则返回 0
      if (wallSignedDistance(wall, ax, ay) <= 0) return 0;
      return best;
    }
  }
}

/**
 * 直线弹道与墙体的最早交点（用于验证“子弹撞墙销毁不反弹、地形不挡子弹”）。
 * 返回距离起点的距离（格），未命中任何墙则返回 null。河流/岩浆/树木不会在此拦截子弹。
 * 传入 forSide（开火方）时忽略该阵营自己的专属墙：己方炮弹可穿过己方基地城墙，敌方城墙仍会拦截。
 */
export interface BulletWallHit {
  /** 命中的墙对象；命中地图外边界墙时为 null（边界不可破坏） */
  wall: MapWall | null;
  /** 命中距离起点的距离（格） */
  distance: number;
  /** 命中点坐标 */
  x: number;
  y: number;
}

/**
 * 直线弹道与墙体的最早交点（带命中墙对象，供可破坏墙体结算伤害）。
 * 规则与 raycastBulletWallDistance 完全一致：只考虑墙与外边界，河流/岩浆/树木不拦截子弹；
 * 传入 forSide 时忽略该阵营自己的专属墙。
 */
export function raycastBulletWallHit(
  map: MapState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  forSide?: WallOwnerSide,
): BulletWallHit | null {
  let bestT: number | null = null;
  let bestWall: MapWall | null = null;
  const consider = (t: number | null, wall: MapWall | null): void => {
    if (t !== null && (bestT === null || t < bestT)) {
      bestT = t;
      bestWall = wall;
    }
  };

  const innerX0 = BORDER_THICKNESS;
  const innerY0 = BORDER_THICKNESS;
  const innerX1 = map.width - BORDER_THICKNESS;
  const innerY1 = map.height - BORDER_THICKNESS;
  const borderSegments: Array<[number, number, number, number]> = [
    [innerX0, innerY0, innerX1, innerY0],
    [innerX1, innerY0, innerX1, innerY1],
    [innerX1, innerY1, innerX0, innerY1],
    [innerX0, innerY1, innerX0, innerY0],
  ];
  for (const [sx0, sy0, sx1, sy1] of borderSegments) {
    consider(segmentIntersectionT(ax, ay, bx, by, sx0, sy0, sx1, sy1), null);
  }

  for (const wall of map.walls) {
    if (!wallBlocksSide(wall, forSide)) continue;
    consider(segmentWallHitT(ax, ay, bx, by, wall), wall);
  }

  if (bestT === null) return null;
  const t = bestT as number;
  const distance = t * Math.hypot(bx - ax, by - ay);
  return { wall: bestWall, distance, x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
}

export function raycastBulletWallDistance(
  map: MapState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  forSide?: WallOwnerSide,
): number | null {
  const hit = raycastBulletWallHit(map, ax, ay, bx, by, forSide);
  return hit === null ? null : hit.distance;
}

/**
 * 计算从观察点出发沿方向 (dx,dy) 在 maxDist 内被视线遮挡物（墙、边界、灌木、树林）截断的距离。
 * 注意：草丛(conceal)、河流、岩浆、沙地均不截断视线射线。
 */
export function raycastVisionDistance(
  map: MapState,
  ox: number,
  oy: number,
  angle: number,
  maxDist: number,
  occluders?: VisionOccluderCache,
): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const ax = ox;
  const ay = oy;
  const bx = ox + dx * maxDist;
  const by = oy + dy * maxDist;

  let bestT = 1;
  const consider = (t: number | null): void => {
    if (t !== null && t < bestT) bestT = t;
  };

  // 边界四边
  const x0 = BORDER_THICKNESS;
  const y0 = BORDER_THICKNESS;
  const x1 = map.width - BORDER_THICKNESS;
  const y1 = map.height - BORDER_THICKNESS;
  consider(segmentIntersectionT(ax, ay, bx, by, x0, y0, x1, y0));
  consider(segmentIntersectionT(ax, ay, bx, by, x1, y0, x1, y1));
  consider(segmentIntersectionT(ax, ay, bx, by, x1, y1, x0, y1));
  consider(segmentIntersectionT(ax, ay, bx, by, x0, y1, x0, y0));

  if (occluders) {
    for (const seg of occluders.segments) {
      // 快速包围盒剔除
      const minX = Math.min(seg[0], seg[2]);
      const maxX = Math.max(seg[0], seg[2]);
      const minY = Math.min(seg[1], seg[3]);
      const maxY = Math.max(seg[1], seg[3]);
      const rayMinX = Math.min(ax, bx);
      const rayMaxX = Math.max(ax, bx);
      const rayMinY = Math.min(ay, by);
      const rayMaxY = Math.max(ay, by);
      if (maxX < rayMinX || minX > rayMaxX || maxY < rayMinY || minY > rayMaxY) continue;
      consider(segmentIntersectionT(ax, ay, bx, by, seg[0], seg[1], seg[2], seg[3]));
    }
    for (const c of occluders.circles) {
      if (Math.hypot(c.x - ox, c.y - oy) - c.r > maxDist) continue;
      consider(segmentCircleT(ax, ay, bx, by, c.x, c.y, c.r));
    }
  }

  return bestT * maxDist;
}

export interface VisionOccluderCache {
  segments: Array<[number, number, number, number]>;
  circles: Array<{ x: number; y: number; r: number }>;
}

export function buildVisionOccluders(map: MapState, forSide?: WallOwnerSide): VisionOccluderCache {
  const segments: Array<[number, number, number, number]> = [];
  const circles: Array<{ x: number; y: number; r: number }> = [];

  for (const wall of map.walls) {
    // 阵营专属墙不遮挡己方视线
    if (!wallBlocksSide(wall, forSide)) continue;
    if (wall.shape === 'circle') {
      circles.push({ x: wall.x, y: wall.y, r: wall.radius });
    } else if (wall.shape === 'rect') {
      const cx = wall.x + wall.w / 2;
      const cy = wall.y + wall.h / 2;
      const rot = ((wall.rotationDeg ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const hw = wall.w / 2;
      const hh = wall.h / 2;
      const corners = [
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ].map(([lx, ly]) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos }));
      for (let i = 0; i < 4; i += 1) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        segments.push([a.x, a.y, b.x, b.y]);
      }
    } else {
      // 胶囊近似为多段线段（视线遮挡精度足够平滑）
      const vx = wall.x2 - wall.x1;
      const vy = wall.y2 - wall.y1;
      const len = Math.hypot(vx, vy) || 1;
      const nx = (-vy / len) * (wall.thickness / 2);
      const ny = (vx / len) * (wall.thickness / 2);
      segments.push([wall.x1 + nx, wall.y1 + ny, wall.x2 + nx, wall.y2 + ny]);
      segments.push([wall.x1 - nx, wall.y1 - ny, wall.x2 - nx, wall.y2 - ny]);
      circles.push({ x: wall.x1, y: wall.y1, r: wall.thickness / 2 });
      circles.push({ x: wall.x2, y: wall.y2, r: wall.thickness / 2 });
    }
  }

  // 视线阻挡地形（灌木、树林）：用平滑轮廓多边形边表示
  for (const shape of map.terrains) {
    const tSpec = getTerrainSpec(shape.terrainId);
    if (tSpec.visionMode !== 'block') continue;
    const outline = getTerrainOutlinePoints(shape, 8);
    if (outline.length >= 2) {
      for (let i = 0; i < outline.length; i += 1) {
        const a = outline[i];
        const b = outline[(i + 1) % outline.length];
        segments.push([a.x, a.y, b.x, b.y]);
      }
    }
  }

  return { segments, circles };
}

/** 返回连续地形的平滑轮廓多边形点集（椭圆/环外圈取采样点） */
export function getTerrainOutlinePoints(shape: TerrainShape, subdivisions = 10): Point[] {
  switch (shape.kind) {
    case 'blob':
      return sampleClosedSpline(shape.points, subdivisions);
    case 'path': {
      const center = sampleOpenSpline(shape.points, subdivisions);
      if (center.length < 2) return center;
      const hw = shape.width / 2;
      const leftSide: Point[] = [];
      const rightSide: Point[] = [];
      for (let i = 0; i < center.length; i += 1) {
        const prev = center[Math.max(0, i - 1)];
        const next = center[Math.min(center.length - 1, i + 1)];
        const vx = next.x - prev.x;
        const vy = next.y - prev.y;
        const len = Math.hypot(vx, vy) || 1;
        const nx = -vy / len;
        const ny = vx / len;
        leftSide.push({ x: center[i].x + nx * hw, y: center[i].y + ny * hw });
        rightSide.push({ x: center[i].x - nx * hw, y: center[i].y - ny * hw });
      }
      return [...leftSide, ...rightSide.reverse()];
    }
    case 'ellipse': {
      const out: Point[] = [];
      const rot = ((shape.rotationDeg ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const count = 36;
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * Math.PI * 2;
        const lx = Math.cos(a) * shape.rx;
        const ly = Math.sin(a) * shape.ry;
        out.push({ x: shape.cx + lx * cos - ly * sin, y: shape.cy + lx * sin + ly * cos });
      }
      return out;
    }
    case 'rect': {
      const r = clamp(shape.radius ?? 1.5, 0, Math.min(shape.w, shape.h) / 2);
      const cx = shape.x + shape.w / 2;
      const cy = shape.y + shape.h / 2;
      const corners: Array<[number, number, number, number]> = [
        // cx, cy, startAngle, endAngle
        [cx + shape.w / 2 - r, cy - shape.h / 2 + r, -Math.PI / 2, 0],
        [cx + shape.w / 2 - r, cy + shape.h / 2 - r, 0, Math.PI / 2],
        [cx - shape.w / 2 + r, cy + shape.h / 2 - r, Math.PI / 2, Math.PI],
        [cx - shape.w / 2 + r, cy - shape.h / 2 + r, Math.PI, Math.PI * 1.5],
      ];
      const raw: Point[] = [];
      for (const [ccx, ccy, a0, a1] of corners) {
        for (let s = 0; s <= 4; s += 1) {
          const a = a0 + ((a1 - a0) * s) / 4;
          raw.push({ x: ccx + Math.cos(a) * r, y: ccy + Math.sin(a) * r });
        }
      }
      const rot = ((shape.rotationDeg ?? 0) * Math.PI) / 180;
      if (!rot) return raw;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      return raw.map((p) => ({
        x: cx + (p.x - cx) * cos - (p.y - cy) * sin,
        y: cy + (p.x - cx) * sin + (p.y - cy) * cos,
      }));
    }
    case 'ring':
      return getTerrainOutlinePoints(
        {
          id: shape.id,
          terrainId: shape.terrainId,
          kind: 'ellipse',
          cx: shape.cx,
          cy: shape.cy,
          rx: shape.rxOuter,
          ry: shape.ryOuter,
          rotationDeg: shape.rotationDeg,
        },
        subdivisions,
      );
  }
}

/* ───────────────────────── 克隆、创建、统计 ───────────────────────── */

export function cloneTerrainShape(shape: TerrainShape): TerrainShape {
  if (shape.kind === 'blob' || shape.kind === 'path') {
    return { ...shape, points: shape.points.map((p) => ({ ...p })) };
  }
  return { ...shape };
}

export function cloneLandmarks(list: readonly LandmarkRegion[]): LandmarkRegion[] {
  return list.map((l) => ({ ...l }));
}

export function cloneMap(map: MapState): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: map.id,
    name: map.name,
    biome: map.biome,
    width: map.width,
    height: map.height,
    baseVisionRadius: map.baseVisionRadius,
    terrains: map.terrains.map(cloneTerrainShape),
    walls: map.walls.map((w) => ({ ...w })),
    landmarks: cloneLandmarks(map.landmarks),
    player: map.player ? { ...map.player } : null,
    enemy: map.enemy ? { ...map.enemy } : null,
  };
}

export function createEmptyMap(width = 128, height = 84, biome: BiomeId = 'desert'): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: `custom-${biome}`,
    name: `${getBiomePalette(biome).name}自定义地图`,
    biome,
    width,
    height,
    baseVisionRadius: getBiomePalette(biome).baseVisionRadius,
    terrains: [],
    walls: [],
    landmarks: [],
    player: { x: 8, y: height / 2 },
    enemy: { x: width - 8, y: height / 2 },
  };
}

export interface WallBreakdown {
  total: number;
  destructible: number;
  indestructible: number;
}

/** 统计墙段/掩体对象数量（连续墙按段/座计数） */
export function countWallBreakdown(map: MapState): WallBreakdown {
  let destructible = 0;
  let indestructible = 0;
  for (const w of map.walls) {
    const spec = getWallSpec(w.wallId);
    if (spec && !spec.destructible) indestructible += 1;
    else destructible += 1;
  }
  return { total: destructible + indestructible, destructible, indestructible };
}

/** 判断某点是否离墙、致命地形过近而不适合直接放置（编辑器提示用） */
export function findWallNearPoint(map: MapState, x: number, y: number): MapWall | null {
  for (let i = map.walls.length - 1; i >= 0; i -= 1) {
    if (isPointInWall(map.walls[i], x, y)) return map.walls[i];
  }
  return null;
}

export function findTerrainShapeAt(map: MapState, x: number, y: number): TerrainShape | null {
  for (let i = map.terrains.length - 1; i >= 0; i -= 1) {
    if (terrainShapeContains(map.terrains[i], x, y)) return map.terrains[i];
  }
  return null;
}

/* ───────────────────────── JSON 序列化（version 3 连续几何） ───────────────────────── */

function roundNumbersDeep(value: unknown): unknown {
  if (typeof value === 'number') return Number.isFinite(value) ? roundCoord(value) : value;
  if (Array.isArray(value)) return value.map(roundNumbersDeep);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = roundNumbersDeep(v);
    }
    return out;
  }
  return value;
}

export function serializeMap(map: MapState): string {
  const data = {
    version: 3,
    format: 'continuous-vector',
    id: map.id,
    name: map.name,
    biome: map.biome,
    width: map.width,
    height: map.height,
    units: '格（浮点连续坐标；1 格与武器射程、车长单位一致）',
    baseVisionRadius: map.baseVisionRadius,
    legend: {
      terrains: 'terrainId 见地形目录：平滑曲线带(path)/椭圆(ellipse)/有机闭合样条(blob)/圆角矩形(rect)/椭圆环(ring)',
      walls: 'wallId 见墙体目录：capsule(连续墙段)、circle(圆形掩体)、rect(旋转圆角墙板)；挡车/视线/弹',
    },
    terrains: map.terrains,
    walls: map.walls,
    landmarks: map.landmarks,
    spawns: {
      player: map.player,
      enemy: map.enemy,
    },
  };
  return JSON.stringify(roundNumbersDeep(data), null, 2);
}

const TERRAIN_KINDS = new Set(['ellipse', 'blob', 'rect', 'path', 'ring']);
const WALL_SHAPES = new Set(['capsule', 'circle', 'rect']);

function num(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`连续地图字段 ${field} 必须是有效数字`);
  }
  return v;
}

function pointArray(v: unknown, field: string, minLen: number): Point[] {
  if (!Array.isArray(v) || v.length < minLen) {
    throw new Error(`连续地图字段 ${field} 需要至少 ${minLen} 个坐标点`);
  }
  return v.map((p, i) => {
    if (!p || typeof p !== 'object') throw new Error(`${field}[${i}] 坐标点无效`);
    const o = p as Record<string, unknown>;
    return { x: num(o.x, `${field}[${i}].x`), y: num(o.y, `${field}[${i}].y`) };
  });
}

export function parseMapJson(text: string): MapState {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('不是有效的 JSON 文件');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('JSON 顶层必须是一个对象');
  }
  const d = raw as Record<string, unknown>;

  if (Array.isArray(d.grid)) {
    throw new Error('这是旧版格子网格地图（含 grid 字符网格），本工作台现使用连续几何地图（version 3），请载入新的连续地图文件');
  }
  if (d.version !== 3) {
    throw new Error('不支持的地图版本：连续地图使用 version 3');
  }

  const width = num(d.width, 'width');
  const height = num(d.height, 'height');
  if (width < 40 || width > 400 || height < 30 || height > 300) {
    throw new Error('连续地图尺寸超出允许范围（宽 40–400 格、高 30–300 格）');
  }

  const biome: BiomeId = isBiomeId(d.biome) ? d.biome : 'desert';
  const knownTerrainIds = new Set(TERRAIN_SPECS.map((s) => s.id));
  const knownWallIds = new Set(WALL_SPECS.map((s) => s.id));

  const terrains: TerrainShape[] = [];
  if (!Array.isArray(d.terrains)) throw new Error('缺少 terrains 地形数组');
  for (let i = 0; i < d.terrains.length; i += 1) {
    const t = d.terrains[i] as Record<string, unknown>;
    if (!t || typeof t !== 'object' || !TERRAIN_KINDS.has(String(t.kind))) {
      throw new Error(`terrains[${i}] 的几何类型 kind 无效`);
    }
    const terrainId = num(t.terrainId, `terrains[${i}].terrainId`);
    if (!knownTerrainIds.has(terrainId)) throw new Error(`terrains[${i}] 未知地形 ID ${terrainId}`);
    const id = typeof t.id === 'string' ? t.id : `t-${i + 1}`;

    switch (t.kind) {
      case 'ellipse':
        terrains.push({
          id,
          terrainId,
          kind: 'ellipse',
          cx: num(t.cx, 'cx'),
          cy: num(t.cy, 'cy'),
          rx: Math.max(0.5, num(t.rx, 'rx')),
          ry: Math.max(0.5, num(t.ry, 'ry')),
          ...(t.rotationDeg !== undefined ? { rotationDeg: num(t.rotationDeg, 'rotationDeg') } : {}),
        });
        break;
      case 'blob':
        terrains.push({ id, terrainId, kind: 'blob', points: pointArray(t.points, `terrains[${i}].points`, 3) });
        break;
      case 'rect':
        terrains.push({
          id,
          terrainId,
          kind: 'rect',
          x: num(t.x, 'x'),
          y: num(t.y, 'y'),
          w: Math.max(0.5, num(t.w, 'w')),
          h: Math.max(0.5, num(t.h, 'h')),
          ...(t.radius !== undefined ? { radius: Math.max(0, num(t.radius, 'radius')) } : {}),
          ...(t.rotationDeg !== undefined ? { rotationDeg: num(t.rotationDeg, 'rotationDeg') } : {}),
        });
        break;
      case 'path':
        terrains.push({
          id,
          terrainId,
          kind: 'path',
          points: pointArray(t.points, `terrains[${i}].points`, 2),
          width: clamp(num(t.width, 'width'), 0.5, 80),
        });
        break;
      case 'ring':
        terrains.push({
          id,
          terrainId,
          kind: 'ring',
          cx: num(t.cx, 'cx'),
          cy: num(t.cy, 'cy'),
          rxOuter: Math.max(1, num(t.rxOuter, 'rxOuter')),
          ryOuter: Math.max(1, num(t.ryOuter, 'ryOuter')),
          rxInner: Math.max(0.5, num(t.rxInner, 'rxInner')),
          ryInner: Math.max(0.5, num(t.ryInner, 'ryInner')),
          ...(t.rotationDeg !== undefined ? { rotationDeg: num(t.rotationDeg, 'rotationDeg') } : {}),
        });
        break;
    }
  }

  const walls: MapWall[] = [];
  if (!Array.isArray(d.walls)) throw new Error('缺少 walls 墙体数组');
  for (let i = 0; i < d.walls.length; i += 1) {
    const w = d.walls[i] as Record<string, unknown>;
    if (!w || typeof w !== 'object' || !WALL_SHAPES.has(String(w.shape))) {
      throw new Error(`walls[${i}] 的 shape 必须是 capsule / circle / rect`);
    }
    const wallId = num(w.wallId, `walls[${i}].wallId`);
    if (!knownWallIds.has(wallId)) throw new Error(`walls[${i}] 未知墙体 ID ${wallId}`);
    const id = typeof w.id === 'string' ? w.id : `w-${i + 1}`;

    if (w.shape === 'capsule') {
      walls.push({
        id,
        wallId,
        shape: 'capsule',
        x1: num(w.x1, 'x1'),
        y1: num(w.y1, 'y1'),
        x2: num(w.x2, 'x2'),
        y2: num(w.y2, 'y2'),
        thickness: clamp(num(w.thickness, 'thickness'), 0.2, 12),
      });
    } else if (w.shape === 'circle') {
      walls.push({
        id,
        wallId,
        shape: 'circle',
        x: num(w.x, 'x'),
        y: num(w.y, 'y'),
        radius: clamp(num(w.radius, 'radius'), 0.2, 30),
      });
    } else {
      walls.push({
        id,
        wallId,
        shape: 'rect',
        x: num(w.x, 'x'),
        y: num(w.y, 'y'),
        w: Math.max(0.2, num(w.w, 'w')),
        h: Math.max(0.2, num(w.h, 'h')),
        ...(w.rotationDeg !== undefined ? { rotationDeg: num(w.rotationDeg, 'rotationDeg') } : {}),
        ...(w.cornerRadius !== undefined ? { cornerRadius: Math.max(0, num(w.cornerRadius, 'cornerRadius')) } : {}),
      });
    }
  }

  const landmarks: LandmarkRegion[] = [];
  if (Array.isArray(d.landmarks)) {
    for (let i = 0; i < d.landmarks.length; i += 1) {
      const l = d.landmarks[i] as Record<string, unknown>;
      if (!l || typeof l !== 'object') continue;
      const x = num(l.x, 'lm.x');
      const y = num(l.y, 'lm.y');
      const w = Math.max(2, num(l.w, 'lm.w'));
      const h = Math.max(2, num(l.h, 'lm.h'));
      if (x < 0 || y < 0 || x + w > width || y + h > height) {
        throw new Error(`地标「${String(l.name ?? i)}」超出地图边界`);
      }
      const kind: LandmarkKind =
        l.kind === 'landmark' || l.kind === 'building-group' || l.kind === 'zone' ? l.kind : 'zone';
      landmarks.push({
        id: typeof l.id === 'string' ? l.id : `lm-${i + 1}`,
        name: typeof l.name === 'string' && l.name.trim() ? l.name : `区域 ${i + 1}`,
        kind,
        x,
        y,
        w,
        h,
        note: typeof l.note === 'string' ? l.note : '',
        ...(typeof l.color === 'string' ? { color: l.color } : {}),
      });
    }
  }

  const spawns = (d.spawns ?? {}) as Record<string, unknown>;
  const parseSpawn = (p: unknown, label: string): Point | null => {
    if (p === null || p === undefined) return null;
    const o = p as Record<string, unknown>;
    const pt = { x: num(o.x, `${label}.x`), y: num(o.y, `${label}.y`) };
    if (!isInsideWorld({ width, height } as MapState, pt.x, pt.y)) {
      throw new Error(`${label} 出生点位于地图外边界墙内`);
    }
    return pt;
  };

  const map: MapState = {
    format: 'continuous',
    version: 3,
    id: typeof d.id === 'string' ? d.id : `map-${Date.now().toString(36)}`,
    name: typeof d.name === 'string' && d.name ? d.name : `${getBiomePalette(biome).name}地图`,
    biome,
    width,
    height,
    baseVisionRadius: d.baseVisionRadius !== undefined ? num(d.baseVisionRadius, 'baseVisionRadius') : getBiomePalette(biome).baseVisionRadius,
    terrains,
    walls,
    landmarks,
    player: parseSpawn(spawns.player, '玩家'),
    enemy: parseSpawn(spawns.enemy, '敌方'),
  };

  for (const [key, label] of [
    ['player', '玩家'],
    ['enemy', '敌方'],
  ] as const) {
    const sp = map[key];
    if (!sp) continue;
    if (isLethalAtPoint(map, sp.x, sp.y)) {
      throw new Error(`${label}出生点位于河流/岩浆等致命地形上，开局即毁，导入被拒绝`);
    }
    if (map.walls.some((w) => isPointInWall(w, sp.x, sp.y))) {
      throw new Error(`${label}出生点位于墙体内部，导入被拒绝`);
    }
  }

  return map;
}
