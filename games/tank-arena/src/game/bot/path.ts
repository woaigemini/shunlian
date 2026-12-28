/**
 * 机器人寻路网格（1 格精度 A*）
 *
 * 直接从 balance-lab/src/multiSim.ts 的 PathGrid 移植，改为游戏本体使用的：
 * - 通行判定直接调用 mapModel.isPassableAt(map, x, y, clearance, forSide)；
 * - 按阵营忽略己方基地城墙（敌方基地城墙阻挡 → 只能从城门 / 破口进入）；
 * - 路径按「起点 6 格 / 终点 3 格」粗块缓存，避免机器人每帧重算 A*。
 *
 * 纯逻辑、零 DOM，可在 Node 中直接测试。
 */

import { isPassableAt, type MapState, type Point, type WallOwnerSide } from '../../mapModel';

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  push(key: number, val: number): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= this.keys[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }

  pop(): number {
    const top = this.vals[0]!;
    const lastKey = this.keys.pop()!;
    const lastVal = this.vals.pop()!;
    if (this.keys.length > 0) {
      this.keys[0] = lastKey;
      this.vals[0] = lastVal;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.keys.length && this.keys[l]! < this.keys[m]!) m = l;
        if (r < this.keys.length && this.keys[r]! < this.keys[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(i: number, j: number): void {
    const tk = this.keys[i]!;
    this.keys[i] = this.keys[j]!;
    this.keys[j] = tk;
    const tv = this.vals[i]!;
    this.vals[i] = this.vals[j]!;
    this.vals[j] = tv;
  }
}

export class BotPathGrid {
  readonly map: MapState;
  readonly side: WallOwnerSide;
  readonly cell = 1;
  readonly cols: number;
  readonly rows: number;
  private readonly passableGrid: Uint8Array;
  private readonly pathCache = new Map<string, Point[]>();

  constructor(map: MapState, side: WallOwnerSide, clearance = 0.85) {
    this.map = map;
    this.side = side;
    this.cols = Math.ceil(map.width / this.cell);
    this.rows = Math.ceil(map.height / this.cell);
    this.passableGrid = new Uint8Array(this.cols * this.rows);
    for (let j = 0; j < this.rows; j += 1) {
      for (let i = 0; i < this.cols; i += 1) {
        const x = (i + 0.5) * this.cell;
        const y = (j + 0.5) * this.cell;
        this.passableGrid[j * this.cols + i] = isPassableAt(map, x, y, clearance, side) ? 1 : 0;
      }
    }
  }

  /** 清空缓存（地图墙体被摧毁 / 基地被毁后调用，使旧路径不再复用） */
  clearCache(): void {
    this.pathCache.clear();
  }

  private cellOf(x: number, y: number): { i: number; j: number } {
    return {
      i: Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell))),
      j: Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell))),
    };
  }

  private nearestPassable(i: number, j: number, maxR = 4): { i: number; j: number } {
    if (this.passableGrid[j * this.cols + i]) return { i, j };
    for (let r = 1; r <= maxR; r += 1) {
      for (let dj = -r; dj <= r; dj += 1) {
        for (let di = -r; di <= r; di += 1) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= this.cols || nj >= this.rows) continue;
          if (this.passableGrid[nj * this.cols + ni]) return { i: ni, j: nj };
        }
      }
    }
    return { i, j };
  }

  private linePassable(ax: number, ay: number, bx: number, by: number): boolean {
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(d / 0.5));
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      if (!isPassableAt(this.map, x, y, 0.85, this.side)) return false;
    }
    return true;
  }

  /** 计算从 from 到 to 的平滑路径（含起点与终点；找不到时退化为直线） */
  findPath(from: Point, to: Point): Point[] {
    const key = `${Math.round(from.x / 6)},${Math.round(from.y / 6)}->${Math.round(to.x / 3)},${Math.round(to.y / 3)}`;
    const cached = this.pathCache.get(key);
    if (cached) return [{ x: from.x, y: from.y }, ...cached.slice(1)];

    const startRaw = this.cellOf(from.x, from.y);
    const goalRaw = this.cellOf(to.x, to.y);
    const start = this.nearestPassable(startRaw.i, startRaw.j);
    const goal = this.nearestPassable(goalRaw.i, goalRaw.j, 8);
    const cols = this.cols;
    const rows = this.rows;
    const n = cols * rows;
    const gScore = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
    const cameFrom = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const startIdx = start.j * cols + start.i;
    const goalIdx = goal.j * cols + goal.i;
    const heap = new MinHeap();
    const h = (idx: number): number => {
      const i = idx % cols;
      const j = (idx - i) / cols;
      const dx = Math.abs(i - goal.i);
      const dy = Math.abs(j - goal.j);
      return Math.max(dx, dy) + 0.41421356 * Math.min(dx, dy);
    };
    gScore[startIdx] = 0;
    heap.push(h(startIdx), startIdx);

    const dirs = [
      [1, 0, 1],
      [-1, 0, 1],
      [0, 1, 1],
      [0, -1, 1],
      [1, 1, 1.41421356],
      [1, -1, 1.41421356],
      [-1, 1, 1.41421356],
      [-1, -1, 1.41421356],
    ] as const;

    let found = false;
    while (heap.size > 0) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goalIdx) {
        found = true;
        break;
      }
      const ci = cur % cols;
      const cj = (cur - ci) / cols;
      for (const [di, dj, cost] of dirs) {
        const ni = ci + di;
        const nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nIdx = nj * cols + ni;
        if (!this.passableGrid[nIdx] || closed[nIdx]) continue;
        if (di !== 0 && dj !== 0) {
          if (!this.passableGrid[cj * cols + ni] || !this.passableGrid[nj * cols + ci]) continue;
        }
        const tentative = gScore[cur]! + cost;
        if (tentative < gScore[nIdx]!) {
          gScore[nIdx] = tentative;
          cameFrom[nIdx] = cur;
          heap.push(tentative + h(nIdx), nIdx);
        }
      }
    }

    const raw: Point[] = [];
    if (found) {
      let cur = goalIdx;
      while (cur !== -1) {
        const ci = cur % cols;
        const cj = (cur - ci) / cols;
        raw.push({ x: (ci + 0.5) * this.cell, y: (cj + 0.5) * this.cell });
        cur = cameFrom[cur]!;
      }
      raw.reverse();
    } else {
      raw.push(
        { x: from.x, y: from.y },
        isPassableAt(this.map, to.x, to.y, 0.85, this.side)
          ? { x: to.x, y: to.y }
          : { x: (goal.i + 0.5) * this.cell, y: (goal.j + 0.5) * this.cell },
      );
    }

    // 终点必须落在可通行格上：目标若在河里 / 岩浆里 / 墙内，
    // 退到最近的可通行格中心，禁止 AI 直接把致命目标点当航点（避免自杀跳河）。
    const safeGoal = isPassableAt(this.map, to.x, to.y, 0.85, this.side)
      ? { x: to.x, y: to.y }
      : { x: (goal.i + 0.5) * this.cell, y: (goal.j + 0.5) * this.cell };
    const pts: Point[] = [{ x: from.x, y: from.y }, ...raw.slice(1, -1), safeGoal];
    // 视线平滑：步长折半查找，避免长路径 O(n²) 采样
    const smooth: Point[] = [pts[0]!];
    let anchor = 0;
    while (anchor < pts.length - 1) {
      let step = pts.length - 1 - anchor;
      let next = anchor + 1;
      while (step > 1) {
        const j = anchor + step;
        if (this.linePassable(pts[anchor]!.x, pts[anchor]!.y, pts[j]!.x, pts[j]!.y)) {
          next = j;
          break;
        }
        step = Math.max(1, Math.floor(step / 2));
      }
      smooth.push(pts[next]!);
      anchor = next;
    }
    this.pathCache.set(key, smooth);
    return smooth;
  }
}

/** 判断两点之间是否有直接可通行直线（不做 A*，用于「是否需要寻路」的快速判断） */
export function hasDirectPath(map: MapState, from: Point, to: Point, side: WallOwnerSide): boolean {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(d / 0.5));
  for (let s = 1; s <= steps; s += 1) {
    const t = s / steps;
    if (!isPassableAt(map, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, 0.85, side)) return false;
  }
  return true;
}