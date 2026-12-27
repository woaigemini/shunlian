import {
  type LandmarkKind,
  type MapState,
  type MapWall,
  type Point,
  type TerrainShape,
  clamp,
  createEmptyMap,
  findNearestPassablePoint,
  isLethalAtPoint,
  isPositionSafeForSpawn,
} from '../mapModel';
import {
  type BiomeId,
  T_BRIDGE,
  T_ROAD,
  WALL_ROCK,
} from '../mapTerrain';

/**
 * 连续向量地图造型构建器（供 src/maps/ 下每张独立地图调用）
 *
 * 所有图形均为连续几何（浮点坐标）：
 * - 地形：有机闭合样条 blob、平滑椭圆、平滑曲线带 path、椭圆环 ring、圆角矩形 rect；
 * - 墙体：胶囊墙段（圆头相接自然连成连续墙体）、任意角度开门墙、圆形岩石/立柱、旋转墙板。
 */

export type PointTuple = readonly [number, number];

/**
 * 设计稿尺寸（可选）：地图原稿按 designWidth × designHeight 设计，
 * 传入后所有坐标与尺寸仍按原设计稿书写，由构建器等比放大到实际地图宽高。
 * 放大以地图中心为基准（各主题地图设计稿中心均在设计稿正中），保证左右镜像公平性不变。
 */
export interface DesignSize {
  readonly designWidth: number;
  readonly designHeight: number;
}


export interface DoorSpec {
  side: 'N' | 'S' | 'E' | 'W';
  /** 0..1 沿该边的位置（0.5 为正中），默认 0.5 */
  fraction?: number;
  /** 门洞净宽（设计稿格数，随地图等比放大），默认 2.8 */
  width?: number;
}

export interface MapMeta {
  biome: BiomeId;
  name: string;
  subtitle: string;
  tagline: string;
  highlights: string[];
  recommended: string;
  build: () => MapState;
}

function hash01(i: number, seed: number): number {
  let h = (i * 374761393 + seed * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** 全局地图尺寸缩放：设计稿坐标不变，实际地图按 0.6 缩小；坦克实际尺寸不变，因此相对地图更显大 */


export class ContinuousMapBuilder {
  readonly map: MapState;
  private counter = 0;
  private readonly designWidth: number;
  private readonly designHeight: number;
  private readonly scaleX: number;
  private readonly scaleY: number;
  /** 长度/厚度/半径的等比放大系数（取横纵缩放几何平均） */
  private readonly scaleLen: number;

  constructor(id: BiomeId, title: string, width: number, height: number, design?: DesignSize) {
    this.map = createEmptyMap(width, height, id);
    this.map.id = id;
    this.map.name = title;
    this.designWidth = design?.designWidth ?? width;
    this.designHeight = design?.designHeight ?? height;
    this.scaleX = width / this.designWidth;
    this.scaleY = height / this.designHeight;
    this.scaleLen = Math.sqrt(this.scaleX * this.scaleY);
  }

  private uid(prefix: string): string {
    this.counter += 1;
    return `${this.map.id}-${prefix}-${this.counter}`;
  }

  /** 设计稿 X 坐标 → 实际地图 X 坐标（以地图中心为基准按比例放大） */
  private tx(x: number): number {
    return this.map.width / 2 + (x - this.designWidth / 2) * this.scaleX;
  }

  /** 设计稿 Y 坐标 → 实际地图 Y 坐标 */
  private ty(y: number): number {
    return this.map.height / 2 + (y - this.designHeight / 2) * this.scaleY;
  }

  /** 设计稿长度/半径/厚度 → 实际地图尺寸 */
  private tl(length: number): number {
    return length * this.scaleLen;
  }

  /** 左右镜像 X 坐标（设计稿坐标系内） */
  mx(x: number): number {
    return this.designWidth - x;
  }

  /* ─────────── 地形原语（连续平滑） ─────────── */

  pushTerrain(shape: TerrainShape): void {
    this.map.terrains.push(shape);
  }

  terrainPath(terrainId: number, pts: ReadonlyArray<PointTuple>, width: number): TerrainShape {
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'path',
      points: pts.map(([x, y]) => ({ x: this.tx(x), y: this.ty(y) })),
      width: this.tl(width),
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 一条左侧连续地形带及其右侧精确镜像带（点列逐点镜像） */
  symTerrainPath(terrainId: number, pts: ReadonlyArray<PointTuple>, width: number): void {
    const shape = this.terrainPath(terrainId, pts, width);
    if (shape.kind !== 'path') return;
    const mirrored = shape.points.map((p) => ({ x: this.map.width - p.x, y: p.y })).reverse();
    this.pushTerrain({
      id: this.uid('terrain'),
      terrainId,
      kind: 'path',
      points: mirrored,
      width: this.tl(width),
    });
  }

  symRoadPath(pts: ReadonlyArray<PointTuple>, width = 4.5): void {
    this.symTerrainPath(T_ROAD, pts, width);
  }

  ellipseTerrain(terrainId: number, cx: number, cy: number, rx: number, ry: number, rotationDeg = 0): TerrainShape {
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'ellipse',
      cx: this.tx(cx),
      cy: this.ty(cy),
      rx: this.tl(rx),
      ry: this.tl(ry),
      rotationDeg,
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 有机闭合样条斑块（控制点围绕椭圆带平滑随机半径，生成非圆形的自然轮廓） */
  blobTerrain(
    terrainId: number,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    opts: { irregularity?: number; seed?: number; count?: number; rotationDeg?: number } = {},
  ): TerrainShape {
    const irr = opts.irregularity ?? 0.24;
    const seed = opts.seed ?? 1;
    const count = opts.count ?? 12;
    const rot = ((opts.rotationDeg ?? 0) * Math.PI) / 180;
    const pts: Point[] = [];
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      const k = 1 + (hash01(i, seed) - 0.5) * 2 * irr;
      const lx = Math.cos(a) * rx * k;
      const ly = Math.sin(a) * ry * k;
      pts.push({
        x: this.tx(cx + lx * Math.cos(rot) - ly * Math.sin(rot)),
        y: this.ty(cy + lx * Math.sin(rot) + ly * Math.cos(rot)),
      });
    }
    const shape: TerrainShape = { id: this.uid('terrain'), terrainId, kind: 'blob', points: pts };
    this.pushTerrain(shape);
    return shape;
  }

  /** 左右严格对称的有机地形：左斑块按控制点精确镜像到右半边 */
  symBlobTerrain(
    terrainId: number,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    opts: { irregularity?: number; seed?: number; count?: number; rotationDeg?: number } = {},
  ): void {
    const shape = this.blobTerrain(terrainId, cx, cy, rx, ry, opts);
    if (shape.kind !== 'blob') return;
    const mirrored: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'blob',
      points: shape.points.map((p) => ({ x: this.map.width - p.x, y: p.y })).reverse(),
    };
    this.pushTerrain(mirrored);
  }

  symEllipseTerrain(terrainId: number, cx: number, cy: number, rx: number, ry: number, rotationDeg = 0): void {
    this.ellipseTerrain(terrainId, cx, cy, rx, ry, rotationDeg);
    this.ellipseTerrain(terrainId, this.mx(cx), cy, rx, ry, -rotationDeg);
  }

  /** 横向贯通、左右严格对称的蜿蜒地形带：左半点列终点落在中轴线，右半自动镜像拼接为一条平滑曲线 */
  symRibbonTerrain(terrainId: number, leftHalfPts: ReadonlyArray<PointTuple>, width: number): TerrainShape {
    const left = leftHalfPts.map(([x, y]) => ({ x: this.tx(x), y: this.ty(y) }));
    const last = leftHalfPts[leftHalfPts.length - 1];
    const endsOnAxis = Math.abs(last[0] - this.designWidth / 2) < 1e-6;
    const reversedSrc = endsOnAxis ? leftHalfPts.slice(0, -1).reverse() : [...leftHalfPts].reverse();
    const mirroredRight = reversedSrc.map(([x, y]) => ({
      x: this.map.width - this.tx(x),
      y: this.ty(y),
    }));
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'path',
      points: [...left, ...mirroredRight],
      width: this.tl(width),
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 闭合带地形（如天然盆地雪原）：左轮廓点 + 右轮廓镜像点组成光滑闭合样条 */
  closedContourTerrain(terrainId: number, contour: ReadonlyArray<PointTuple>): TerrainShape {
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'blob',
      points: contour.map(([x, y]) => ({ x: this.tx(x), y: this.ty(y) })),
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 左右对称的竖向/横向河道或雪带：传入单侧（左岸）自上而下点列，自动生成镜像右岸并闭合 */
  symmetricChannelTerrain(terrainId: number, leftBankTopToBottom: ReadonlyArray<PointTuple>): TerrainShape {
    const left = leftBankTopToBottom.map(([x, y]) => ({ x: this.tx(x), y: this.ty(y) }));
    const right = [...left].reverse().map((p) => ({ x: this.map.width - p.x, y: p.y }));
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'blob',
      points: [...left, ...right],
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 椭圆环带地形（环形岩浆护城河、环形水池） */
  ringTerrain(terrainId: number, cx: number, cy: number, rxOuter: number, ryOuter: number, rxInner: number, ryInner: number): TerrainShape {
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'ring',
      cx: this.tx(cx),
      cy: this.ty(cy),
      rxOuter: this.tl(rxOuter),
      ryOuter: this.tl(ryOuter),
      rxInner: this.tl(rxInner),
      ryInner: this.tl(ryInner),
    };
    this.pushTerrain(shape);
    return shape;
  }

  /** 圆角矩形地形（广场、道路平台；大圆角半径避免生硬方框感） */
  roundedRectTerrain(terrainId: number, cx: number, cy: number, w: number, h: number, radius = 3, rotationDeg = 0): TerrainShape {
    const ww = this.tl(w);
    const hh = this.tl(h);
    const shape: TerrainShape = {
      id: this.uid('terrain'),
      terrainId,
      kind: 'rect',
      x: this.tx(cx) - ww / 2,
      y: this.ty(cy) - hh / 2,
      w: ww,
      h: hh,
      radius: this.tl(radius),
      rotationDeg,
    };
    this.pushTerrain(shape);
    return shape;
  }

  roadPath(pts: ReadonlyArray<PointTuple>, width = 4.5): TerrainShape {
    return this.terrainPath(T_ROAD, pts, width);
  }

  /* ─────────── 桥梁（跨在致命地形上方，后画覆盖先画） ─────────── */

  bridge(x1: number, y1: number, x2: number, y2: number, width = 4): TerrainShape {
    const wx1 = this.tx(x1);
    const wy1 = this.ty(y1);
    const wx2 = this.tx(x2);
    const wy2 = this.ty(y2);
    const ww = this.tl(width);
    const mx = (wx1 + wx2) / 2;
    const my = (wy1 + wy2) / 2;
    const len = Math.hypot(wx2 - wx1, wy2 - wy1);
    const angle = (Math.atan2(wy2 - wy1, wx2 - wx1) * 180) / Math.PI;
    const shape: TerrainShape = {
      id: this.uid('bridge'),
      terrainId: T_BRIDGE,
      kind: 'rect',
      x: mx - len / 2,
      y: my - ww / 2,
      w: len,
      h: ww,
      radius: this.tl(0.35),
      rotationDeg: angle,
    };
    this.pushTerrain(shape);
    return shape;
  }

  symBridge(x1: number, y1: number, x2: number, y2: number, width = 4): void {
    this.bridge(x1, y1, x2, y2, width);
    this.bridge(this.mx(x1), y1, this.mx(x2), y2, width);
  }

  /* ─────────── 连续墙体原语 ─────────── */

  pushWall(wall: MapWall): void {
    // 不允许墙漂在河流/岩浆最上层（若该点最上层地形是致命液体则忽略这段墙）
    this.map.walls.push(wall);
  }

  seg(x1: number, y1: number, x2: number, y2: number, thickness: number, wallId: number): MapWall {
    const wall: MapWall = {
      id: this.uid('wall'),
      wallId,
      shape: 'capsule',
      x1: this.tx(x1),
      y1: this.ty(y1),
      x2: this.tx(x2),
      y2: this.ty(y2),
      thickness: this.tl(thickness),
    };
    this.pushWall(wall);
    return wall;
  }

  symSeg(x1: number, y1: number, x2: number, y2: number, thickness: number, wallId: number): void {
    this.seg(x1, y1, x2, y2, thickness, wallId);
    this.seg(this.mx(x1), y1, this.mx(x2), y2, thickness, wallId);
  }

  boulder(x: number, y: number, radius: number, wallId = WALL_ROCK): MapWall {
    const wall: MapWall = {
      id: this.uid('wall'),
      wallId,
      shape: 'circle',
      x: this.tx(x),
      y: this.ty(y),
      radius: this.tl(radius),
    };
    this.pushWall(wall);
    return wall;
  }

  symBoulder(x: number, y: number, radius: number, wallId = WALL_ROCK): void {
    this.boulder(x, y, radius, wallId);
    this.boulder(this.mx(x), y, radius, wallId);
  }

  slab(cx: number, cy: number, w: number, h: number, rotationDeg: number, wallId: number): void {
    const ww = this.tl(w);
    const hh = this.tl(h);
    this.pushWall({
      id: this.uid('wall'),
      wallId,
      shape: 'rect',
      x: this.tx(cx) - ww / 2,
      y: this.ty(cy) - hh / 2,
      w: ww,
      h: hh,
      rotationDeg,
      cornerRadius: this.tl(Math.min(0.35, w * 0.2, h * 0.2)),
    });
  }

  symSlab(cx: number, cy: number, w: number, h: number, rotationDeg: number, wallId: number): void {
    this.slab(cx, cy, w, h, rotationDeg, wallId);
    this.slab(this.mx(cx), cy, w, h, -rotationDeg, wallId);
  }

  /** 一条任意方向的连续墙，在指定比例位置留门洞（门洞边缘为圆角墙垛） */
  wallWithDoors(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    doorFractions: number[],
    doorWidth: number,
    thickness: number,
    wallId: number,
  ): void {
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.5) return;

    const intervals: Array<[number, number]> = [];
    const jambPad = thickness / 2 + 0.12; // 补偿胶囊圆头向门洞内凸出的半径，确保净门宽 = doorWidth
    for (const f of doorFractions) {
      const c = clamp(f, 0, 1) * L;
      const a = clamp(c - doorWidth / 2 - jambPad, 0, L);
      const b = clamp(c + doorWidth / 2 + jambPad, 0, L);
      if (b > a) intervals.push([a, b]);
    }
    intervals.sort((p, q) => p[0] - q[0]);
    const merged: Array<[number, number]> = [];
    for (const it of intervals) {
      if (merged.length && it[0] <= merged[merged.length - 1][1] + 0.01) {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], it[1]);
      } else {
        merged.push([...it] as [number, number]);
      }
    }

    const emit = (d0: number, d1: number): void => {
      if (d1 - d0 < 0.45) return;
      const t0 = d0 / L;
      const t1 = d1 / L;
      this.seg(x1 + (x2 - x1) * t0, y1 + (y2 - y1) * t0, x1 + (x2 - x1) * t1, y1 + (y2 - y1) * t1, thickness, wallId);
    };

    let cursor = 0;
    for (const [a, b] of merged) {
      emit(cursor, a);
      cursor = Math.max(cursor, b);
    }
    emit(cursor, L);
  }

  /**
   * 连续建筑轮廓（四边任意角度可旋转）：圆角墙段拼成，按指定门洞位置开门。
   */
  wallBox(
    cx: number,
    cy: number,
    w: number,
    h: number,
    rotationDeg: number,
    wallId: number,
    thickness = 1.1,
    doors: DoorSpec[] = [
      { side: 'N', width: 3 },
      { side: 'S', width: 3 },
    ],
  ): void {
    const rad = (rotationDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const hw = w / 2;
    const hh = h / 2;
    const toWorld = (lx: number, ly: number): Point => ({
      x: cx + lx * cos - ly * sin,
      y: cy + lx * sin + ly * cos,
    });
    const sides: Record<DoorSpec['side'], [Point, Point]> = {
      N: [toWorld(-hw, -hh), toWorld(hw, -hh)],
      E: [toWorld(hw, -hh), toWorld(hw, hh)],
      S: [toWorld(hw, hh), toWorld(-hw, hh)],
      W: [toWorld(-hw, hh), toWorld(-hw, -hh)],
    };
    const sideOrder: DoorSpec['side'][] = ['N', 'E', 'S', 'W'];
    for (const side of sideOrder) {
      const ds = doors.filter((d) => d.side === side);
      const fractions = ds.map((d) => d.fraction ?? 0.5);
      const dw = ds.length > 0 ? Math.max(...ds.map((d) => d.width ?? 3)) : 0;
      const [a, b] = sides[side];
      this.wallWithDoors(a.x, a.y, b.x, b.y, fractions, dw, thickness, wallId);
    }
  }

  symWallBox(
    cx: number,
    cy: number,
    w: number,
    h: number,
    rotationDeg: number,
    wallId: number,
    thickness = 1.1,
    doors: DoorSpec[] = [
      { side: 'N', width: 3 },
      { side: 'S', width: 3 },
    ],
  ): void {
    this.wallBox(cx, cy, w, h, rotationDeg, wallId, thickness, doors);
    const mirrorDoors: DoorSpec[] = doors.map((d) => ({
      side: d.side === 'E' ? 'W' : d.side === 'W' ? 'E' : d.side,
      fraction: d.fraction !== undefined ? 1 - d.fraction : 0.5,
      width: d.width ?? 3,
    }));
    this.wallBox(this.mx(cx), cy, w, h, -rotationDeg, wallId, thickness, mirrorDoors);
  }

  /** 多边形/堡垒环形墙（按顶点连胶囊段，skipEdges 为留作大门不画的边索引） */
  polygonWall(pts: ReadonlyArray<PointTuple>, thickness: number, wallId: number, skipEdges: number[] = []): void {
    const n = pts.length;
    for (let i = 0; i < n; i += 1) {
      if (skipEdges.includes(i)) continue;
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % n];
      this.seg(x1, y1, x2, y2, thickness, wallId);
    }
  }

  symPolygonWall(pts: ReadonlyArray<PointTuple>, thickness: number, wallId: number, skipEdges: number[] = []): void {
    this.polygonWall(pts, thickness, wallId, skipEdges);
    const mirror = pts.map(([x, y]) => [this.mx(x), y] as const).reverse();
    // 镜像后对应边序：跳过同样镜像的边
    const n = pts.length;
    const mirrorSkip: number[] = skipEdges.map((i) => (n - 2 - i + n) % n);
    this.polygonWall(mirror, thickness, wallId, mirrorSkip);
  }

  /* ─────────── 地标与收尾 ─────────── */

  addLandmark(
    kind: LandmarkKind,
    name: string,
    cx: number,
    cy: number,
    w: number,
    h: number,
    note: string,
    color?: string,
  ): void {
    const ww = this.tl(w);
    const hh = this.tl(h);
    this.map.landmarks.push({
      id: this.uid('lm'),
      name,
      kind,
      x: this.tx(cx) - ww / 2,
      y: this.ty(cy) - hh / 2,
      w: ww,
      h: hh,
      note,
      ...(color ? { color } : {}),
    });
  }

  addSymLandmark(
    kind: LandmarkKind,
    nameLeft: string,
    nameRight: string,
    cxLeft: number,
    cy: number,
    w: number,
    h: number,
    note: string,
    color?: string,
  ): void {
    this.addLandmark(kind, nameLeft, cxLeft, cy, w, h, note, color);
    this.addLandmark(kind, nameRight, this.mx(cxLeft), cy, w, h, note, color);
  }

  finalize(playerStart: Point): MapState {
    // 确保出生点与周围净空安全（playerStart 仍为设计稿坐标）
    const p = findNearestPassablePoint(this.map, { x: this.tx(playerStart.x), y: this.ty(playerStart.y) });
    const e = { x: this.map.width - p.x, y: p.y };
    const safeP = isPositionSafeForSpawn(this.map, p);
    const safeE = isPositionSafeForSpawn(this.map, e);
    if (!safeP || !safeE) {
      // 若镜像处恰好非对称受阻，各自就近找安全点
      this.map.player = p;
      this.map.enemy = findNearestPassablePoint(this.map, e);
    } else {
      this.map.player = { x: p.x, y: p.y };
      this.map.enemy = e;
    }

    // 安全兜底：移除中心落在致命河流/岩浆上的墙，避免墙漂在致命液体上
    this.map.walls = this.map.walls.filter((w) => {
      let cx = 0;
      let cy = 0;
      if (w.shape === 'capsule') {
        cx = (w.x1 + w.x2) / 2;
        cy = (w.y1 + w.y2) / 2;
      } else if (w.shape === 'circle') {
        cx = w.x;
        cy = w.y;
      } else {
        cx = w.x + w.w / 2;
        cy = w.y + w.h / 2;
      }
      return !isLethalAtPoint(this.map, cx, cy);
    });
    return this.map;
  }
}
