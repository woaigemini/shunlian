/**
 * 多玩家 / 车库制对战模拟器（1v1 / 2v2 / 3v3，每人 6 车车库、一次上一辆）
 *
 * 规则（按用户确认）：
 * - 每名玩家一个 6 台坦克的车库（3 轻/装甲 + 2 中 + 1 重），按顺序出场；
 * - 一场战斗中每名玩家一次只上场 1 辆，阵亡后等待 reinforceDelay（默认 4s）补上下一辆，
 *   直到车库 6 辆全部耗尽（该玩家退场）；
 * - 1v1 = 每方 1 名玩家（同时 1 辆在场），2v2 = 每方 2 名玩家（同时 2 辆在场），
 *   3v3 = 每方 3 名玩家（同时 3 辆在场）；每方总坦克数 = 玩家数 × 6；
 * - 每名玩家绑定一种战术脚本（tactics.ts），双方共用同一套 AI 执行代码、仅参数不同；
 * - 胜负：基地模式 = 基地被毁 或 一方全部玩家车库耗尽；无基地模式 = 一方全部玩家车库耗尽。
 *
 * 所有底层数值与结算直接调用游戏真实模块（不修改任何游戏代码）：
 * src/unit（assembleUnit / computeUnitSurvival / applyWeaponHitToHull / resolveCoreExplosion）、
 * src/controlDebug/vehicleSim（stepVehicle）、src/weapons（evaluateHit / maxFlightDistance / WEAPON_MODELS）、
 * src/mapModel（raycastBulletWallHit / segmentCircleT / isPassableAt / isLethalAtPoint）、
 * src/base（BaseBattle）、src/game/sim 导出的纯函数（createTankRuntime / turretPivotWorld / resolveHullAgainstMap 等）。
 */

import {
  BaseBattle,
  baseLocalToWorld,
  baseSpecForMode,
  evaluateWeaponAgainstBase,
  type BaseSide,
  type BaseSpec,
  type BaseTurretTarget,
} from '../../src/base';
import {
  BORDER_THICKNESS,
  isLethalAtPoint,
  isPassableAt,
  raycastBulletWallDistance,
  raycastBulletWallHit,
  segmentCircleT,
  segmentRectT,
  wallBlocksSide,
  wallSignedDistance,
  type MapState,
  type MapWall,
  type Point,
} from '../../src/mapModel';
import { getWallSpec } from '../../src/mapTerrain';
import {
  angleDifference,
  createVehicleSimState,
  degToRad,
  stepVehicle,
  type HullDynamics,
  type TurretSlotDynamics,
  type VehicleSimState,
} from '../../src/controlDebug/vehicleSim';
import type { ChassisIntent } from '../../src/controlDebug/bindings';
import {
  applyDamageToHull,
  applyWeaponHitToHull,
  assembleUnit,
  resolveCoreExplosion,
  type UnitBlueprint,
} from '../../src/unit';
import { evaluateHit, maxFlightDistance } from '../../src/weapons/formulas';
import { WEAPON_CATALOG } from '../../src/weapons/catalog';
import { WEAPON_MODELS } from '../../src/weapons/weaponModel';
import type { WeaponKind, WeaponSpec } from '../../src/weapons/types';
import {
  TURRET_CHARGE_HIT_VULNERABILITY,
  TURRET_CHARGE_MAGAZINE,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_MOVE_DEBUFF,
  chargeFanOffsets,
  chargeRateScale,
  chargeShotCountByRatio,
  getTurretChargeSpec,
} from '../../src/turret/charge';
import {
  StarField,
  STAR_RULES,

  starReloadMultiplier,
  type StarPickup,
} from '../../src/game/starSystem';
import {
  convergeSecondaryWeaponAngle,
  DEFAULT_SECONDARY_WEAPON_CONVERGE,
} from '../../src/turret/aimAssist';
import { applyWeaponHitToDetector, isDetectorOperational } from '../../src/turret/detector';
import {
  applyTankStarLevel,
  createTankRuntime,
  hullDynamicsOf,
  innerBoundsOf,
  platformDynamicsOf,
  resetTankState,
  resolveHullAgainstMap,
  turretPivotWorld,
  HIT_RADIUS,
  HULL_RADIUS,
  RESPAWN_DELAY,
  TRACK_GAUGE,
  type TankRuntime,
} from '../../src/game/sim';
import { tacticById, type TacticDef, type TacticId } from './tactics';

/* ───────────────────────── 随机源 ───────────────────────── */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ───────────────────────── 空间哈希加速（按 8 格桶索引墙体，行为与 mapModel 原函数一致） ───────────────────────── */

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

function wallHitT(ax: number, ay: number, bx: number, by: number, wall: MapWall): number | null {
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
      if (wallSignedDistance(wall, ax, ay) <= 0) return 0;
      return best;
    }
  }
}

export class MapProbe {
  readonly map: MapState;
  private readonly bucketSize = 8;
  private readonly buckets = new Map<number, MapWall[]>();
  private readonly destroyed = new Set<string>();

  constructor(map: MapState) {
    this.map = map;
    const bs = this.bucketSize;
    for (const wall of map.walls) {
      let minX: number;
      let minY: number;
      let maxX: number;
      let maxY: number;
      if (wall.shape === 'circle') {
        minX = wall.x - wall.radius;
        maxX = wall.x + wall.radius;
        minY = wall.y - wall.radius;
        maxY = wall.y + wall.radius;
      } else if (wall.shape === 'capsule') {
        minX = Math.min(wall.x1, wall.x2) - wall.thickness / 2;
        maxX = Math.max(wall.x1, wall.x2) + wall.thickness / 2;
        minY = Math.min(wall.y1, wall.y2) - wall.thickness / 2;
        maxY = Math.max(wall.y1, wall.y2) + wall.thickness / 2;
      } else {
        const halfDiag = Math.hypot(wall.w, wall.h) / 2;
        const cx = wall.x + wall.w / 2;
        const cy = wall.y + wall.h / 2;
        minX = cx - halfDiag;
        maxX = cx + halfDiag;
        minY = cy - halfDiag;
        maxY = cy + halfDiag;
      }
      const pad = 2.4;
      const i0 = Math.floor((minX - pad) / bs);
      const i1 = Math.floor((maxX + pad) / bs);
      const j0 = Math.floor((minY - pad) / bs);
      const j1 = Math.floor((maxY + pad) / bs);
      for (let j = j0; j <= j1; j += 1) {
        for (let i = i0; i <= i1; i += 1) {
          const key = j * 100000 + i;
          let arr = this.buckets.get(key);
          if (!arr) {
            arr = [];
            this.buckets.set(key, arr);
          }
          arr.push(wall);
        }
      }
    }
  }

  markDestroyed(wallId: string): void {
    this.destroyed.add(wallId);
  }

  private nearby(x: number, y: number): MapWall[] {
    const bs = this.bucketSize;
    return this.buckets.get(Math.floor(y / bs) * 100000 + Math.floor(x / bs)) ?? [];
  }

  private blocks(wall: MapWall, side?: BaseSide): boolean {
    if (this.destroyed.has(wall.id)) return false;
    return wallBlocksSide(wall, side);
  }

  /** 与 mapModel.isPassableAt 同口径（边界 + 墙体 + 致命地形），只检查附近桶内墙体 */
  isPassable(x: number, y: number, clearance: number, side?: BaseSide): boolean {
    const m = BORDER_THICKNESS + clearance;
    if (x < m || y < m || x > this.map.width - m || y > this.map.height - m) return false;
    for (const wall of this.nearby(x, y)) {
      if (!this.blocks(wall, side)) continue;
      if (wallSignedDistance(wall, x, y) < clearance) return false;
    }
    if (isLethalAtPoint(this.map, x, y)) return false;
    return true;
  }

  /** 与 GameSim.resolveHullAgainstMap 同算法（3 轮法线推出），只遍历附近桶内墙体 */
  resolveHull(
    x: number,
    y: number,
    radius: number,
    forSide?: BaseSide,
  ): { x: number; y: number; hit: boolean; pushX: number; pushY: number } {
    let px = x;
    let py = y;
    let hit = false;
    let pushX = 0;
    let pushY = 0;
    const eps = 0.01;
    for (let pass = 0; pass < 3; pass += 1) {
      for (const wall of this.nearby(px, py)) {
        if (!this.blocks(wall, forSide)) continue;
        const d = wallSignedDistance(wall, px, py);
        if (d >= radius) continue;
        hit = true;
        let gx = (wallSignedDistance(wall, px + eps, py) - wallSignedDistance(wall, px - eps, py)) / (2 * eps);
        let gy = (wallSignedDistance(wall, px, py + eps) - wallSignedDistance(wall, px, py - eps)) / (2 * eps);
        const gl = Math.hypot(gx, gy);
        if (gl < 1e-6) {
          let cx = 0;
          let cy = 0;
          if (wall.shape === 'circle') {
            cx = wall.x;
            cy = wall.y;
          } else if (wall.shape === 'capsule') {
            cx = (wall.x1 + wall.x2) / 2;
            cy = (wall.y1 + wall.y2) / 2;
          } else {
            cx = wall.x + wall.w / 2;
            cy = wall.y + wall.h / 2;
          }
          const dx = px - cx;
          const dy = py - cy;
          const dl = Math.hypot(dx, dy) || 1;
          gx = dx / dl;
          gy = dy / dl;
        } else {
          gx /= gl;
          gy /= gl;
        }
        const push = radius - d;
        px += gx * push;
        py += gy * push;
        pushX += gx * push;
        pushY += gy * push;
      }
    }
    return { x: px, y: py, hit, pushX, pushY };
  }

  /** 与 mapModel.raycastBulletWallHit 同口径（含边界墙），只检查弹道经过桶内的墙体 */
  raycastBulletWallHit(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    forSide?: BaseSide,
  ): { wall: MapWall | null; distance: number; x: number; y: number } | null {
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
    const innerX1 = this.map.width - BORDER_THICKNESS;
    const innerY1 = this.map.height - BORDER_THICKNESS;
    consider(segmentIntersectionT(ax, ay, bx, by, innerX0, innerY0, innerX1, innerY0), null);
    consider(segmentIntersectionT(ax, ay, bx, by, innerX1, innerY0, innerX1, innerY1), null);
    consider(segmentIntersectionT(ax, ay, bx, by, innerX1, innerY1, innerX0, innerY1), null);
    consider(segmentIntersectionT(ax, ay, bx, by, innerX0, innerY1, innerX0, innerY0), null);

    const segLen = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(segLen / (this.bucketSize / 2)));
    const seen = new Set<string>();
    for (let s = 0; s <= steps; s += 1) {
      const t = steps === 0 ? 0 : s / steps;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      for (const wall of this.nearby(px, py)) {
        if (seen.has(wall.id) || !this.blocks(wall, forSide)) continue;
        seen.add(wall.id);
        consider(wallHitT(ax, ay, bx, by, wall), wall);
      }
    }
    if (bestT === null) return null;
    const t = bestT as number;
    const distance = t * segLen;
    return { wall: bestWall, distance, x: ax + (bx - ax) * t, y: ay + (by - ay) * t };
  }

  raycastBulletWallDistance(ax: number, ay: number, bx: number, by: number, forSide?: BaseSide): number | null {
    const hit = this.raycastBulletWallHit(ax, ay, bx, by, forSide);
    return hit === null ? null : hit.distance;
  }
}

/* ───────────────────────── A* 寻路网格 ───────────────────────── */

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

/**
 * 1 格精度 A* 寻路网格（按阵营忽略己方基地城墙；敌方基地城墙阻挡 → 只能从城门/破口进入）。
 * 同一战场同一阵营的路径带缓存，多局复用。
 */
export class PathGrid {
  readonly map: MapState;
  readonly side: BaseSide;
  readonly cell = 1;
  readonly cols: number;
  readonly rows: number;
  private readonly probe: MapProbe;
  private readonly passableGrid: Uint8Array;
  private readonly pathCache = new Map<string, Point[]>();

  constructor(map: MapState, side: BaseSide, clearance = 0.85, probe?: MapProbe) {
    this.map = map;
    this.side = side;
    this.probe = probe ?? new MapProbe(map);
    this.cols = Math.ceil(map.width / this.cell);
    this.rows = Math.ceil(map.height / this.cell);
    this.passableGrid = new Uint8Array(this.cols * this.rows);
    for (let j = 0; j < this.rows; j += 1) {
      for (let i = 0; i < this.cols; i += 1) {
        const x = (i + 0.5) * this.cell;
        const y = (j + 0.5) * this.cell;
        this.passableGrid[j * this.cols + i] = this.probe.isPassable(x, y, clearance, side) ? 1 : 0;
      }
    }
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
      if (!this.probe.isPassable(x, y, 0.85, this.side)) return false;
    }
    return true;
  }

  findPath(from: Point, to: Point): Point[] {
    // 6 格粗块缓存：附近位置复用同一条路径（只替换起点），避免机器人走位后频繁重算 A*
    const key = `${Math.round(from.x / 6)},${Math.round(from.y / 6)}->${Math.round(to.x / 3)},${Math.round(to.y / 3)}`;
    const cached = this.pathCache.get(key);
    if (cached) {
      return [{ x: from.x, y: from.y }, ...cached.slice(1)];
    }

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
      raw.push({ x: from.x, y: from.y }, { x: to.x, y: to.y });
    }

    const pts: Point[] = [{ x: from.x, y: from.y }, ...raw.slice(1, -1), { x: to.x, y: to.y }];
    // 视线平滑（步长折半查找，避免长路径 O(n²) 采样）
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

/* ───────────────────────── 选项与结果类型 ───────────────────────── */

/** 对局无硬性上限；满 20 分钟仍未分出胜负时强制平局 */
export const MATCH_DRAW_TIME = 1200;

export interface PlayerLoadout {
  /** 玩家名（仅展示） */
  name: string;
  /** 6 台坦克车库（按出场顺序） */
  garage: UnitBlueprint[];
  /** 战术脚本 */
  tactic: TacticId;
}

export interface BotConfig {
  /** 一阶提前量瞄准（人类会打提前量；双方机器人同样开启） */
  lead: boolean;
  /** 开火对准容差（rad），与 GameSim 敌方 AI 一致 0.05 */
  fireToleranceRad: number;
  /** 瞄准/开火最远距离 = 主武器有效射程 + 该余量 */
  engageRangeBonus: number;
}

const DEFAULT_BOT: BotConfig = {
  lead: true,
  fireToleranceRad: 0.05,
  engageRangeBonus: 10,
};

export interface TeamSimOptions {
  map: MapState;
  /** 双方玩家列表（1v1 = 各 1 名，2v2 = 各 2 名，3v3 = 各 3 名） */
  players: { player: PlayerLoadout[]; enemy: PlayerLoadout[] };
  baseEnabled: boolean;
  /** 阵亡后补下一辆的延迟（秒），默认与游戏一致 4s */
  reinforceDelay?: number;
  /** 无基地模式的出生点（按玩家索引）；基地模式自动使用停机坪/城内车位 */
  spawns?: { player: Point[]; enemy: Point[] };
  seed?: number;
  /** 可选技术上限；缺省无上限，实际到 MATCH_DRAW_TIME 强制平局 */
  maxTime?: number;
  dt?: number;
  pathGrids?: { player: PathGrid; enemy: PathGrid };
  bot?: Partial<BotConfig>;
  /** 是否启用星阶系统（默认关闭，保持既有平衡矩阵基线；专项套件显式开启） */
  stars?: boolean;
  /** 是否启用炮台蓄力齐射（默认关闭；仅蓄力战术会使用） */
  charge?: boolean;
}

export interface DeploymentRecord {
  tankIndex: number;
  name: string;
  spawnedAt: number;
  diedAt: number | null;
  shots: number;
  hits: number;
  damage: number;
  baseDamage: number;
  kills: number;
}

export interface PlayerResult {
  side: BaseSide;
  index: number;
  name: string;
  tactic: TacticId;
  garage: string[];
  deployed: number;
  remaining: number;
  exhausted: boolean;
  kills: number;
  deaths: number;
  damage: number;
  baseDamage: number;
  turretKills: number;
  deployments: DeploymentRecord[];
}

export interface TeamSimResult {
  winner: BaseSide | 'draw';
  reason: 'base' | 'elimination' | 'timeout';
  time: number;
  playersPerSide: number;
  kills: Record<BaseSide, number>;
  deaths: Record<BaseSide, number>;
  tanksTotal: Record<BaseSide, number>;
  tanksDeployed: Record<BaseSide, number>;
  tanksLost: Record<BaseSide, number>;
  tanksAlive: Record<BaseSide, number>;
  tankHp: Record<BaseSide, number>;
  baseHp: Record<BaseSide, number>;
  baseMaxHp: number;
  baseTurretsAlive: Record<BaseSide, number>;
  shots: Record<BaseSide, number>;
  hits: Record<BaseSide, number>;
  damage: Record<BaseSide, number>;
  baseDamage: Record<BaseSide, number>;
  turretKills: Record<BaseSide, number>;
  firstKillTime: number;
  explosions: number;
  /** 星阶拾取次数 / 星辉超载次数 / 结束时存活坦克星级总和（未开启星阶时全为 0） */
  starPickups: Record<BaseSide, number>;
  starOverdrives: Record<BaseSide, number>;
  starLevelSum: Record<BaseSide, number>;
  starsEnabled: boolean;
  chargeEnabled: boolean;
  players: PlayerResult[];
}

interface Crew {
  id: string;
  side: BaseSide;
  playerIndex: number;
  name: string;
  garage: UnitBlueprint[];
  tactic: TacticDef;
  nextTankIndex: number;
  activeTankIndex: number;
  runtime: TankRuntime | null;
  sim: VehicleSimState;
  hullDyn: HullDynamics | null;
  platformDyn: TurretSlotDynamics | null;
  spawn: Point;
  spawnFace: number;
  deployAt: number;
  exhausted: boolean;
  // AI 状态
  path: Point[] | null;
  pathAnchor: Point | null;
  pathGoalKey: string;
  pathIndex: number;
  orbitDir: 1 | -1;
  checkPos: Point;
  checkTimer: number;
  stuckCount: number;
  reverseUntil: number;
  reverseTurn: number;
  pendingAim: Point | null;
  pendingFire: boolean;
  /** 攻城站位缓存（能直视敌方基地核心、且尽量在炮塔射界外的位置） */
  siegeKey: string;
  siegePointCache: Point | null;
  // 统计
  kills: number;
  deaths: number;
  shots: number;
  hits: number;
  damage: number;
  baseDamage: number;
  turretKills: number;
  deployments: DeploymentRecord[];
  lastHitBy: string | null;
}

interface TeamShell {
  ownerSide: BaseSide;
  ownerUnitId: string;
  slotIndex: number;
  baseTurretIndex?: number;
  weaponId: WeaponKind;
  weapon: WeaponSpec;
  x: number;
  y: number;
  vx: number;
  vy: number;
  traveled: number;
  maxDistance: number;
}

interface WallRuntime {
  id: string;
  name: string;
  destructible: boolean;
  defense: number;
  hp: number;
  alive: boolean;
}

function otherSide(side: BaseSide): BaseSide {
  return side === 'player' ? 'enemy' : 'player';
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/* ───────────────────────── 主模拟器 ───────────────────────── */

export class TeamSim {
  readonly map: MapState;
  readonly baseBattle: BaseBattle;
  /** 本场基地规格：按每方玩家数缩放（1v1 3000 / 2v2 4200 / 3v3 4800，baseSpecForMode） */
  readonly baseSpec: BaseSpec;
  readonly rng: () => number;
  readonly dt: number;
  readonly maxTime: number;
  readonly baseEnabled: boolean;
  readonly reinforceDelay: number;
  readonly bot: BotConfig;
  readonly playersPerSide: number;
  /** 星阶系统（仅 starsEnabled 时推进；纯逻辑复用 src/game/starSystem） */
  readonly stars: StarField;
  readonly starsEnabled: boolean;
  /** 炮台蓄力齐射（仅 chargeEnabled 时允许蓄力战术使用） */
  readonly chargeEnabled: boolean;
  /** 本场每方玩家数（1 / 2 / 3），用于 3v3 多车集火公式 */
  private readonly teamSize: number;
  readonly crews: Crew[] = [];
  simTime = 0;
  winner: BaseSide | 'draw' | null = null;
  winReason: TeamSimResult['reason'] | null = null;

  private shells: TeamShell[] = [];
  private readonly probe: MapProbe;
  private wallStates = new Map<string, WallRuntime>();
  private pathGrids: { player: PathGrid; enemy: PathGrid } | null;
  private focusTarget: Record<BaseSide, string | null> = { player: null, enemy: null };
  private stats = {
    kills: { player: 0, enemy: 0 },
    deaths: { player: 0, enemy: 0 },
    shots: { player: 0, enemy: 0 },
    hits: { player: 0, enemy: 0 },
    damage: { player: 0, enemy: 0 },
    baseDamage: { player: 0, enemy: 0 },
    turretKills: { player: 0, enemy: 0 },
    firstKillTime: -1,
    explosions: 0,
    starPickups: { player: 0, enemy: 0 },
    starOverdrives: { player: 0, enemy: 0 },
  };

  constructor(options: TeamSimOptions) {
    // 基地 HP 按模式缩放：1v1 3000 / 2v2 4200 / 3v3 4800（与游戏 BASE_MODE_HP 同口径）
    const teamSize = Math.max(options.players.player.length, options.players.enemy.length);
    this.teamSize = teamSize;
    this.baseSpec = baseSpecForMode(teamSize);
    this.baseBattle = new BaseBattle({
      map: options.map,
      active: options.baseEnabled,
      spec: this.baseSpec,
      // 同帧双毁且基地伤害完全相同时的第二判定：存活坦克血量总和更高的一方获胜
      tieBreakStrength: (side) => this.remainingGarageStrength(side),
    });
    this.map = this.baseBattle.map;
    this.probe = new MapProbe(this.map);
    this.baseEnabled = this.baseBattle.active;
    this.reinforceDelay = options.reinforceDelay ?? RESPAWN_DELAY;
    this.rng = mulberry32(options.seed ?? 1);
    this.dt = options.dt ?? 1 / 20;
    this.maxTime = options.maxTime ?? Number.POSITIVE_INFINITY;
    this.bot = { ...DEFAULT_BOT, ...options.bot };
    this.pathGrids = options.pathGrids ?? null;
    this.playersPerSide = Math.max(options.players.player.length, options.players.enemy.length);
    this.starsEnabled = options.stars ?? false;
    this.chargeEnabled = options.charge ?? false;
    this.stars = new StarField(this.map);

    this.initWallStates();
    this.spawnCrews(options);
    // 开局所有玩家第 1 辆坦克立即上场
    for (const crew of this.crews) this.deployNext(crew);
  }

  private initWallStates(): void {
    for (const wall of this.map.walls) {
      const spec = getWallSpec(wall.wallId);
      const destructible = spec?.destructible ?? false;
      this.wallStates.set(wall.id, {
        id: wall.id,
        name: spec?.name ?? '墙体',
        destructible,
        defense: spec?.defense ?? 0,
        hp: destructible && spec ? spec.hp : Number.POSITIVE_INFINITY,
        alive: true,
      });
    }
  }

  private spawnPointFor(side: BaseSide, playerIndex: number, options: TeamSimOptions): { point: Point; face: number } {
    const count = this.playersPerSide;
    if (!this.baseEnabled) {
      const custom = options.spawns?.[side]?.[playerIndex];
      const point = custom ?? { x: 10, y: 10 };
      const enemyPoint =
        options.spawns?.[otherSide(side)]?.[playerIndex] ??
        options.spawns?.[otherSide(side)]?.[0] ??
        { x: this.map.width - 10, y: this.map.height - 10 };
      return { point, face: Math.atan2(enemyPoint.y - point.y, enemyPoint.x - point.x) };
    }
    const placement = this.baseBattle.placements[side];
    const other = this.baseBattle.placements[otherSide(side)];
    if (count <= 1) {
      const sp = this.baseBattle.getSpawn(side);
      return { point: { x: sp.x, y: sp.y }, face: sp.faceAngle };
    }
    // 多玩家出生：基地城内停车位（一排 5 个车位，可停 5 辆重坦）
    const vList = count === 2 ? [-3.2, 3.2] : [-6.4, 0, 6.4];
    const v = vList[playerIndex] ?? 0;
    const point = baseLocalToWorld(placement, 3.0, v);
    return {
      point,
      face: Math.atan2(other.center.y - point.y, other.center.x - point.x),
    };
  }

  /** 同帧双毁第二判定：该方当前存活坦克的 HP 总和（已耗尽的车库成员按 0 计） */
  private remainingGarageStrength(side: BaseSide): number {
    let score = 0;
    for (const crew of this.crews) {
      if (crew.side !== side || crew.exhausted) continue;
      const runtime = crew.runtime;
      if (!runtime || !runtime.alive || runtime.life.coreDestroyed) continue;
      score += Math.max(0, runtime.life.hp);
    }
    return score;
  }

  private spawnCrews(options: TeamSimOptions): void {
    for (const side of ['player', 'enemy'] as const) {
      const list = options.players[side];
      for (let i = 0; i < list.length; i += 1) {
        const p = list[i]!;
        const { point, face } = this.spawnPointFor(side, i, options);
        const crew: Crew = {
          id: `${side}-p${i}`,
          side,
          playerIndex: i,
          name: p.name,
          garage: p.garage,
          tactic: tacticById(p.tactic),
          nextTankIndex: 0,
          activeTankIndex: -1,
          runtime: null,
          sim: createVehicleSimState(point.x, point.y, []),
          hullDyn: null,
          platformDyn: null,
          spawn: point,
          spawnFace: face,
          deployAt: 0,
          exhausted: false,
          path: null,
          pathAnchor: null,
          pathGoalKey: '',
          pathIndex: 0,
          orbitDir: i % 2 === 0 ? 1 : -1,
          checkPos: { x: point.x, y: point.y },
          checkTimer: 0,
          stuckCount: 0,
          reverseUntil: 0,
          reverseTurn: 1,
          pendingAim: null,
          pendingFire: false,
          siegeKey: '',
          siegePointCache: null,
          kills: 0,
          deaths: 0,
          shots: 0,
          hits: 0,
          damage: 0,
          baseDamage: 0,
          turretKills: 0,
          deployments: [],
          lastHitBy: null,
        };
        this.crews.push(crew);
      }
    }
  }

  private isAlive(crew: Crew): boolean {
    return crew.runtime !== null && crew.runtime.alive;
  }

  private hasTanksRemaining(crew: Crew): boolean {
    return this.isAlive(crew) || !crew.exhausted;
  }

  /** 让该玩家的下一辆坦克出场（一次只上一辆）；不合规蓝图按新对战规则禁止入场，直接跳过该车位 */
  private deployNext(crew: Crew): void {
    let idx = -1;
    let bp: UnitBlueprint | null = null;
    while (crew.nextTankIndex < crew.garage.length) {
      const nextIdx = crew.nextTankIndex;
      crew.nextTankIndex += 1;
      const candidate = crew.garage[nextIdx]!;
      if (!assembleUnit(candidate).compatible) continue;
      idx = nextIdx;
      bp = candidate;
      break;
    }
    if (bp === null) {
      crew.exhausted = true;
      return;
    }
    const rt = createTankRuntime(crew.side, bp);
    const sim = createVehicleSimState(crew.spawn.x, crew.spawn.y, rt.turrets.map((t) => t.slotIndex));
    resetTankState(rt, sim, crew.spawn, crew.spawnFace);
    crew.runtime = rt;
    crew.sim = sim;
    crew.hullDyn = hullDynamicsOf(rt);
    crew.platformDyn = platformDynamicsOf(rt);
    crew.activeTankIndex = idx;
    crew.path = null;
    crew.pathAnchor = null;
    crew.pathGoalKey = '';
    crew.pathIndex = 0;
    crew.checkPos = { x: crew.spawn.x, y: crew.spawn.y };
    crew.checkTimer = 0;
    crew.stuckCount = 0;
    crew.reverseUntil = 0;
    crew.pendingAim = null;
    crew.pendingFire = false;
    crew.lastHitBy = null;
    crew.siegeKey = '';
    crew.siegePointCache = null;
    crew.deployments.push({
      tankIndex: idx,
      name: bp.name,
      spawnedAt: Math.round(this.simTime * 100) / 100,
      diedAt: null,
      shots: 0,
      hits: 0,
      damage: 0,
      baseDamage: 0,
      kills: 0,
    });
  }

  private currentDeployment(crew: Crew): DeploymentRecord | null {
    return crew.deployments.length > 0 ? crew.deployments[crew.deployments.length - 1]! : null;
  }

  private ensurePathGrids(): { player: PathGrid; enemy: PathGrid } {
    if (!this.pathGrids) {
      this.pathGrids = {
        player: new PathGrid(this.map, 'player', 0.85, this.probe),
        enemy: new PathGrid(this.map, 'enemy', 0.85, this.probe),
      };
    }
    return this.pathGrids;
  }

  private syncDynamics(crew: Crew): void {
    if (!crew.runtime) return;
    crew.hullDyn = hullDynamicsOf(crew.runtime);
    crew.platformDyn = platformDynamicsOf(crew.runtime);
  }

  /* ───────────────────────── 主循环 ───────────────────────── */

  step(): void {
    if (this.winner !== null) return;
    const dt = this.dt;
    this.simTime += dt;

    this.stepDeploys();
    this.stepStars();
    this.stepBots(dt);
    this.stepSeparate();
    this.stepLethal();
    this.stepTankWeapons(dt);
    this.stepBaseTurrets(dt);
    this.stepShells(dt);
    this.checkEnd();
  }

  run(): TeamSimResult {
    while (this.winner === null && this.simTime < Math.min(this.maxTime, MATCH_DRAW_TIME)) {
      this.step();
    }
    if (this.winner === null) {
      this.winner = 'draw';
      this.winReason = 'timeout';
    }
    return this.result();
  }

  private stepDeploys(): void {
    for (const crew of this.crews) {
      if (crew.exhausted || this.isAlive(crew)) continue;
      if (this.simTime < crew.deployAt) continue;
      // 基地被毁 / 对局结束不再补车（由 checkEnd 结束对局）
      if (this.baseEnabled && !this.baseBattle.canRespawn(crew.side)) continue;
      this.deployNext(crew);
    }
  }

  /* ───────────────────────── 星阶系统（复用 src/game/starSystem） ───────────────────────── */

  /**
   * 推进星场刷新、拾取与星辉超载计时。
   * 与 GameSim 口径一致：星成对刷新在四角对角；拾取最近者优先；死亡掉落（换车后新坦克 0 星）。
   * 团队模式暂不模拟「溢出星转移窗口」，满星溢出统一转为自身 30s 星辉超载（在报告边界注明）。
   */
  private stepStars(): void {
    if (!this.starsEnabled) return;
    this.stars.step(this.simTime);

    // 星辉超载到期
    for (const crew of this.crews) {
      const rt = crew.runtime;
      if (!rt || !rt.overdriveActive) continue;
      if (this.simTime >= rt.overdriveUntil) {
        rt.overdriveActive = false;
        rt.overdriveUntil = 0;
        this.syncDynamics(crew);
      }
    }

    const contacts = this.crews
      .filter((c) => this.isAlive(c))
      .map((c) => ({ id: c.id, x: c.sim.x, y: c.sim.y, alive: true }));
    const picks = this.stars.collectAll(this.simTime, contacts);
    for (const pick of picks) {
      const crew = this.crews.find((c) => c.id === pick.ownerId);
      if (crew) this.acquireStar(crew, pick.pickup);
    }
  }

  /** 拾取一颗星：未满 3 星 → 永久 +1 星阶；满星 → 30s 星辉超载 */
  private acquireStar(crew: Crew, pickup: StarPickup): void {
    const rt = crew.runtime;
    if (!rt || !rt.alive) return;
    this.stats.starPickups[crew.side] += 1;
    if (rt.starLevel >= 3) {
      rt.overdriveUntil = this.simTime + STAR_RULES.overdriveDuration;
      rt.overdriveActive = true;
      this.stats.starOverdrives[crew.side] += 1;
      this.syncDynamics(crew);
    } else {
      applyTankStarLevel(rt, rt.starLevel + 1);
      this.syncDynamics(crew);
    }
    void pickup;
  }

  private checkEnd(): void {
    if (this.baseEnabled && this.baseBattle.isOver) {
      this.winner = this.baseBattle.winner ?? 'draw';
      this.winReason = 'base';
      return;
    }
    const remaining = { player: 0, enemy: 0 };
    for (const side of ['player', 'enemy'] as const) {
      for (const crew of this.crews) {
        if (crew.side === side && this.hasTanksRemaining(crew)) remaining[side] += 1;
      }
    }
    if (remaining.player === 0 && remaining.enemy === 0) {
      this.winner = 'draw';
      this.winReason = 'elimination';
    } else if (remaining.player === 0) {
      this.winner = 'enemy';
      this.winReason = 'elimination';
    } else if (remaining.enemy === 0) {
      this.winner = 'player';
      this.winReason = 'elimination';
    }
  }

  /* ───────────────────────── 阵亡 / 殉爆 ───────────────────────── */

  private explodeTank(crew: Crew, killerId: string | null, lethal = false): void {
    const rt = crew.runtime;
    if (!rt || !rt.alive) return;
    if (!rt.life.coreDestroyed) applyDamageToHull(rt.life, rt.life.maxHp + 1);
    rt.alive = false;
    crew.deaths += 1;
    this.stats.deaths[crew.side] += 1;
    this.stats.explosions += 1;
    if (this.stats.firstKillTime < 0) this.stats.firstKillTime = this.simTime;
    const rec = this.currentDeployment(crew);
    if (rec) rec.diedAt = Math.round(this.simTime * 100) / 100;

    // 车库还有下一辆 → 等待补车；否则该玩家退场
    if (crew.nextTankIndex < crew.garage.length) {
      crew.deployAt = this.simTime + this.reinforceDelay;
    } else {
      crew.exhausted = true;
    }

    if (!lethal) {
      this.stats.kills[otherSide(crew.side)] += 1;
      const killer = killerId ? this.crews.find((c) => c.id === killerId) : null;
      if (killer) {
        killer.kills += 1;
        const krec = this.currentDeployment(killer);
        if (krec) krec.kills += 1;
      }
    }

    const sim = crew.sim;
    const pos = { x: sim.x, y: sim.y };
    sim.hullV = 0;
    sim.hullOmega = 0;
    sim.leftTrackV = 0;
    sim.rightTrackV = 0;
    for (const t of sim.turrets) t.omega = 0;

    // 殉爆范围伤害：波及爆炸方所有存活敌方坦克（真实 survival 公式 + 逐目标墙体遮挡）
    const enemies = this.crews.filter((c) => c.side !== crew.side && this.isAlive(c));
    if (enemies.length === 0) return;
    const targets = enemies.map((e) => {
      const occluded =
        this.probe.raycastBulletWallDistance(pos.x, pos.y, e.sim.x, e.sim.y, crew.side) !== null;
      return {
        id: e.id,
        x: e.sim.x,
        y: e.sim.y,
        defense: e.runtime!.assembled.summary.frontDefense,
        hp: e.runtime!.life.hp,
        occluded,
      };
    });
    const outcome = resolveCoreExplosion(rt.assembled, pos, targets);
    for (let i = 0; i < enemies.length; i += 1) {
      const res = outcome.results[i];
      const e = enemies[i]!;
      if (!res || res.damage <= 0 || !this.isAlive(e)) continue;
      const applied = applyDamageToHull(e.runtime!.life, res.damage);
      if (applied.damageTaken > 0) {
        e.lastHitBy = crew.id;
        this.stats.damage[crew.side] += applied.damageTaken;
        crew.damage += applied.damageTaken;
      }
      if (applied.coreDestroyedNow) this.explodeTank(e, crew.id);
    }
  }

  /* ───────────────────────── 机器人 AI（战术脚本） ───────────────────────── */

  private primaryWeaponOf(crew: Crew): { slotIndex: number; weapon: WeaponSpec | null } {
    const rt = crew.runtime!;
    let best: { slotIndex: number; weapon: WeaponSpec } | null = null;
    for (const t of rt.turrets) {
      if (!t.weapon) continue;
      if (!best || t.slotIndex < best.slotIndex) best = { slotIndex: t.slotIndex, weapon: t.weapon };
    }
    if (!best) return { slotIndex: rt.turrets[0]?.slotIndex ?? 0, weapon: null };
    return best;
  }

  private leadPoint(pivot: Point, target: Point, vel: Point, speed: number): Point {
    if (!this.bot.lead || speed <= 1e-6) return target;
    let t = Math.hypot(target.x - pivot.x, target.y - pivot.y) / speed;
    let ax = target.x + vel.x * t;
    let ay = target.y + vel.y * t;
    t = Math.hypot(ax - pivot.x, ay - pivot.y) / speed;
    ax = target.x + vel.x * t;
    ay = target.y + vel.y * t;
    return { x: ax, y: ay };
  }

  private hasLOS(from: Point, to: Point, side: BaseSide): boolean {
    return this.probe.raycastBulletWallDistance(from.x, from.y, to.x, to.y, side) === null;
  }

  /**
   * 攻城站位：在敌方基地正面扇形范围内找一个“能直视基地核心（无墙遮挡）”且尽量在主炮塔射界（18 格）外的位置。
   * 标准炮优先 20.5 格（反制窗口），重炮 12.5 格（满伤区），轻炮 14 格；flankBias 时偏好大角度侧翼。
   */
  private siegePoint(crew: Crew, w: WeaponSpec | null, flankBias: boolean): Point | null {
    if (!this.baseEnabled) return null;
    const enemyBase = this.baseBattle.placements[otherSide(crew.side)];
    const center = enemyBase.center;
    const key = `${w?.id ?? 'none'}:${flankBias ? 'F' : 'N'}:${crew.playerIndex % 2}`;
    if (crew.siegeKey === key && crew.siegePointCache) return crew.siegePointCache;
    const ownCenter = this.baseBattle.placements[crew.side].center;
    const baseDir = Math.atan2(ownCenter.y - center.y, ownCenter.x - center.x);
    const mainTurret = enemyBase.turrets[0]?.position ?? center;
    const desiredR =
      w?.id === 'standard-cannon' ? 20.5 : w?.id === 'heavy-cannon' ? 12.5 : w?.id === 'light-cannon' ? 14 : 11;
    let best: { p: Point; score: number } | null = null;
    const radii = [desiredR, desiredR + 2, desiredR - 2, 17, 15, 12];
    for (const r of radii) {
      for (let deg = -80; deg <= 80; deg += 5) {
        const a = baseDir + (deg * Math.PI) / 180;
        const p = { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
        if (!this.probe.isPassable(p.x, p.y, 1.0, crew.side)) continue;
        if (this.probe.raycastBulletWallDistance(p.x, p.y, center.x, center.y, crew.side) !== null) continue;
        const dTurret = Math.hypot(p.x - mainTurret.x, p.y - mainTurret.y);
        const outOfTurret = dTurret > 18.5 ? 60 : 0;
        const flankBonus = flankBias ? Math.abs(deg) * 0.8 : 0;
        const flankPenalty = flankBias && Math.abs(deg) < 30 ? -25 : 0;
        const score = outOfTurret + flankBonus + flankPenalty - Math.abs(r - desiredR) * 2 - Math.abs(deg) * 0.08;
        if (!best || score > best.score) best = { p, score };
      }
    }
    const result =
      best?.p ?? { x: center.x + Math.cos(baseDir) * desiredR, y: center.y + Math.sin(baseDir) * desiredR };
    crew.siegeKey = key;
    crew.siegePointCache = result;
    return result;
  }

  /** 团队集火目标：同方所有玩家共享（只在开启 focusFire 的玩家间生效） */
  private updateFocusTargets(alive: Crew[]): void {
    for (const side of ['player', 'enemy'] as const) {
      const mates = alive.filter((c) => c.side === side);
      const enemies = alive.filter((c) => c.side !== side);
      const focusTactics = mates.filter((c) => c.tactic.focusFire);
      if (focusTactics.length === 0 || enemies.length === 0) {
        this.focusTarget[side] = null;
        continue;
      }
      const wantsWeak = focusTactics.some((c) => c.tactic.targetPriority === 'lowest-hp');
      let best: Crew | null = null;
      if (wantsWeak) {
        let bestHp = Number.POSITIVE_INFINITY;
        for (const e of enemies) {
          const hp = e.runtime!.life.hp;
          if (hp < bestHp - 1e-6) {
            bestHp = hp;
            best = e;
          }
        }
      } else {
        const cx = mates.reduce((s, c) => s + c.sim.x, 0) / mates.length;
        const cy = mates.reduce((s, c) => s + c.sim.y, 0) / mates.length;
        let bestD = Number.POSITIVE_INFINITY;
        for (const e of enemies) {
          const d = Math.hypot(e.sim.x - cx, e.sim.y - cy);
          if (d < bestD) {
            bestD = d;
            best = e;
          }
        }
      }
      this.focusTarget[side] = best ? best.id : null;
    }
  }

  /** 最近的己方半场星：开局 60s 内主动抢（30 格），之后只顺路捡 10 格内，避免整场追星避战 */
  private nearestActiveStar(crew: Crew): StarPickup | null {
    let best: StarPickup | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const pickup of this.stars.activePickups) {
      const ownHalf = crew.side === 'player' ? pickup.x <= this.map.width / 2 : pickup.x >= this.map.width / 2;
      if (!ownHalf) continue;
      const d = Math.hypot(pickup.x - crew.sim.x, pickup.y - crew.sim.y);
      if (d < bestDist) {
        bestDist = d;
        best = pickup;
      }
    }
    const chaseRadius = this.simTime < 60 ? 30 : 10;
    return bestDist <= chaseRadius ? best : null;
  }

  private stepBots(dt: number): void {
    const alive = this.crews.filter((c) => this.isAlive(c));
    this.updateFocusTargets(alive);    // 两阶段更新：先基于同一帧快照为所有存活坦克计算意图/瞄准点，再统一推进车体。
    // 避免先遍历的一方先移动、后遍历的一方“多看一帧”带来的左右侧系统性偏差。
    const decisions: Array<{ crew: Crew; intent: ChassisIntent; aimPoint: Point | null }> = [];

    for (const crew of alive) {
      const rt = crew.runtime!;
      const sim = crew.sim;
      const tactic = crew.tactic;
      const primary = this.primaryWeaponOf(crew);
      const w = primary.weapon;
      const leadSlot = rt.turrets[0]?.slotIndex ?? 0;
      const pivot = turretPivotWorld(rt, sim, leadSlot);
      const maxEngage = w ? w.effectiveRange + this.bot.engageRangeBonus : 0;
      const shellSpeed = w ? w.muzzleVelocity : 30;

      const ownBaseCenter = this.baseEnabled ? this.baseBattle.placements[crew.side].center : null;
      const enemyBaseCenter = this.baseEnabled ? this.baseBattle.placements[otherSide(crew.side)].center : null;
      // 基地模式「总攻阶段」（基地节奏再设计）：150s 后基地进入过载（BaseBattle 炮塔停机 + 核心熔毁 + 攻城穿深折算），
      // 除守家外，携带标准炮 / 重炮的机器人切换基地优先，边向攻城位推进边交战，进入射界与视线即优先轰基地
      const assaultPhase =
        this.baseEnabled &&
        tactic.movement !== 'defend' &&
        this.baseBattle.inAssaultPhase &&
        (w?.id === 'standard-cannon' || w?.id === 'heavy-cannon');
      const preferBase = tactic.basePriority === 'first' || assaultPhase;

      // ── 1. 目标选择 ──
      let aimPoint: Point | null = null;
      let targetTank: Crew | null = null;
      let targetBase = false;
      let targetDist = Number.POSITIVE_INFINITY;

      if (w) {
        interface Cand {
          crew: Crew;
          dist: number;
          hp: number;
        }
        const cands: Cand[] = [];
        for (const e of alive) {
          if (e.side === crew.side) continue;
          const d = Math.hypot(e.sim.x - sim.x, e.sim.y - sim.y);
          if (d > maxEngage) continue;
          if (!this.hasLOS(pivot, { x: e.sim.x, y: e.sim.y }, crew.side)) continue;
          cands.push({ crew: e, dist: d, hp: e.runtime!.life.hp });
        }
        const pickByPriority = (): Cand | null => {
          if (cands.length === 0) return null;
          if (tactic.focusFire) {
            const ft = this.focusTarget[crew.side];
            const hit = cands.find((c) => c.crew.id === ft);
            if (hit) return hit;
          }
          if (tactic.targetPriority === 'lowest-hp') {
            return cands.reduce((a, b) => (b.hp < a.hp - 1e-6 || (Math.abs(b.hp - a.hp) <= 1e-6 && b.dist < a.dist) ? b : a));
          }
          return cands.reduce((a, b) => (b.dist < a.dist ? b : a));
        };

        let baseCand: { dist: number } | null = null;
        if (enemyBaseCenter && this.baseBattle.bases[otherSide(crew.side)].alive) {
          const d = Math.hypot(enemyBaseCenter.x - sim.x, enemyBaseCenter.y - sim.y);
          if (d <= maxEngage + 2 && this.hasLOS(pivot, enemyBaseCenter, crew.side)) {
            const canDamage = rt.turrets.some(
              (t) =>
                t.weapon &&
                evaluateWeaponAgainstBase(t.weapon, d, this.baseSpec, this.baseBattle.inAssaultPhase).damage > 0,
            );
            if (canDamage) baseCand = { dist: d };
          }
        }

        const tankPick = pickByPriority();
        if (preferBase && baseCand) {
          targetBase = true;
          aimPoint = enemyBaseCenter;
          targetDist = baseCand.dist;
        } else if (tankPick) {
          targetTank = tankPick.crew;
          targetDist = tankPick.dist;
          const vel = {
            x: Math.cos(targetTank.sim.hullAngle) * targetTank.sim.hullV,
            y: Math.sin(targetTank.sim.hullAngle) * targetTank.sim.hullV,
          };
          aimPoint = this.leadPoint(pivot, { x: targetTank.sim.x, y: targetTank.sim.y }, vel, shellSpeed);
        } else if (baseCand) {
          targetBase = true;
          aimPoint = enemyBaseCenter;
          targetDist = baseCand.dist;
        }
      }

      // ── 2. 走位意图 ──
      let intent: ChassisIntent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
      const desiredRange = w ? clamp(w.effectiveRange * tactic.engageRangeFactor, 5, 18) : 10;
      const home = ownBaseCenter ?? crew.spawn;
      const defendRadius = tactic.defendRadius ?? 10;
      const distHome = Math.hypot(sim.x - home.x, sim.y - home.y);
      const baseRange =
        w?.id === 'standard-cannon' ? 20.5 : w?.id === 'heavy-cannon' ? 12.5 : w?.id === 'light-cannon' ? 14 : 10;
      const siegeGoal = enemyBaseCenter ? this.siegePoint(crew, w, tactic.movement === 'flank') : null;

      if (tactic.movement === 'defend') {
        // 守家：始终留在己方基地/出生点附近，不追击
        if (distHome > defendRadius) {
          intent = this.followPath(crew, home, dt, null);
        } else if (targetTank) {
          const dx = targetTank.sim.x - sim.x;
          const dy = targetTank.sim.y - sim.y;
          const d = Math.hypot(dx, dy);
          const bearing = Math.atan2(dy, dx);
          if (d <= desiredRange + 3) {
            if (d < desiredRange * 0.55) intent = this.steerToward(crew, bearing + Math.PI, dt);
            else if (tactic.orbit) intent = this.steerToward(crew, bearing + (crew.orbitDir * Math.PI) / 2, dt);
            else intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
          } else {
            intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
          }
        } else {
          // 无目标：回守家位置后原地待命
          if (distHome > 4) intent = this.followPath(crew, home, dt, null);
          else intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
        }
      } else if (targetBase && enemyBaseCenter) {
        const dx = enemyBaseCenter.x - sim.x;
        const dy = enemyBaseCenter.y - sim.y;
        const d = Math.hypot(dx, dy);
        const bearing = Math.atan2(dy, dx);
        if (d > baseRange + 3) {
          intent = this.followPath(crew, siegeGoal ?? enemyBaseCenter, dt, null);
        } else if (d < baseRange - 3) {
          intent = this.steerToward(crew, bearing + Math.PI, dt);
        } else if (tactic.orbit) {
          intent = this.steerToward(crew, bearing + (crew.orbitDir * Math.PI) / 2, dt);
        } else {
          intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
        }
      } else if (targetTank) {
        const dx = targetTank.sim.x - sim.x;
        const dy = targetTank.sim.y - sim.y;
        const d = Math.hypot(dx, dy);
        const bearing = Math.atan2(dy, dx);
        if ((tactic.movement === 'rush-base' || assaultPhase) && enemyBaseCenter) {
          // 直冲基地 / 总攻阶段：不因路上遇敌停下，边向攻城位推进边开火
          intent = this.followPath(crew, siegeGoal ?? enemyBaseCenter, dt, null);
        } else if (tactic.movement === 'flank' && enemyBaseCenter && siegeGoal) {
          const farFromFlank = Math.hypot(siegeGoal.x - sim.x, siegeGoal.y - sim.y) > 6;
          const baseDist = Math.hypot(enemyBaseCenter.x - sim.x, enemyBaseCenter.y - sim.y);
          if (farFromFlank && baseDist > 22) {
            intent = this.followPath(crew, siegeGoal, dt, null);
          } else if (d > desiredRange + 2.5) {
            intent = this.steerToward(crew, bearing, dt);
          } else if (d < desiredRange * 0.55) {
            intent = this.steerToward(crew, bearing + Math.PI, dt);
          } else if (tactic.orbit) {
            intent = this.steerToward(crew, bearing + (crew.orbitDir * Math.PI) / 2, dt);
          } else {
            intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
          }
        } else if (d > desiredRange + 2.5) {
          intent = this.steerToward(crew, bearing, dt);
        } else if (d < desiredRange * 0.55) {
          intent = this.steerToward(crew, bearing + Math.PI, dt);
        } else if (tactic.orbit) {
          intent = this.steerToward(crew, bearing + (crew.orbitDir * Math.PI) / 2, dt);
        } else {
          intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
        }
      } else {
        // ── 无可见目标 ──
        // 星阶开启时，每队 1 号玩家在开局 60s 内主动抢己方近角星（starFocus 战术所有玩家都抢）
        const starGoal =
          this.starsEnabled && tactic.movement !== 'defend' && (crew.playerIndex === 0 || tactic.starFocus)
            ? this.nearestActiveStar(crew)
            : null;
        if (tactic.movement === 'defend') {
          if (distHome > 4) intent = this.followPath(crew, home, dt, null);
          else intent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
        } else if (starGoal) {
          intent = this.followPath(crew, { x: starGoal.x, y: starGoal.y }, dt, null);
        } else if (tactic.movement === 'hold-mid' && enemyBaseCenter) {
          const mid = { x: this.map.width / 2, y: this.map.height / 2 };
          const dm = Math.hypot(mid.x - sim.x, mid.y - sim.y);
          if (dm > 5) intent = this.followPath(crew, mid, dt, null);
          else {
            const bearing = Math.atan2(enemyBaseCenter.y - sim.y, enemyBaseCenter.x - sim.x);
            intent = tactic.orbit
              ? this.steerToward(crew, bearing + (crew.orbitDir * Math.PI) / 2, dt)
              : { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
          }
        } else if (enemyBaseCenter && siegeGoal) {
          intent = this.followPath(crew, siegeGoal, dt, null);
        } else {
          // 无基地竞技场：逼近最近的敌方玩家
          let nearest: Crew | null = null;
          let nd = Number.POSITIVE_INFINITY;
          for (const e of alive) {
            if (e.side === crew.side) continue;
            const d = Math.hypot(e.sim.x - sim.x, e.sim.y - sim.y);
            if (d < nd) {
              nd = d;
              nearest = e;
            }
          }
          const goal = nearest ? { x: nearest.sim.x, y: nearest.sim.y } : { x: this.map.width / 2, y: this.map.height / 2 };
          // 用 A* 绕过掩体/中央岩石接近敌人（直线被掩体挡住时不会隔墙对峙卡死）
          intent = this.followPath(crew, goal, dt, null);
        }
      }

      decisions.push({ crew, intent, aimPoint });
    }

    // 第二阶段：统一推进车体 → 碰撞推出 → 开火判定（移动→开火→弹道，与 GameSim 顺序一致）
    for (const { crew, intent, aimPoint } of decisions) {
      const rt = crew.runtime!;
      const sim = crew.sim;
      const primary = this.primaryWeaponOf(crew);
      const w = primary.weapon;
      const leadSlot = rt.turrets[0]?.slotIndex ?? 0;
      stepVehicle(sim, {
        dt,
        hullMode: 'wasd',
        turretMode: 'mouse',
        hull: crew.hullDyn!,
        moveSpeedScale: rt.chargeActive ? TURRET_CHARGE_MOVE_DEBUFF : 1,
        turretSlots: [crew.platformDyn!],
        platform: crew.platformDyn!,
        trackGauge: TRACK_GAUGE,
        chassisIntent: intent,
        turretKeyTurn: 0,
        mouseAim: aimPoint,
        turretPivot: (slotIndex) => turretPivotWorld(rt, sim, slotIndex),
        bounds: innerBoundsOf(this.map),
        obstacles: [],
        hullRadius: HULL_RADIUS,
      });
      this.resolveWalls(crew);
      crew.pendingAim = aimPoint;
      crew.pendingFire = false;
      if (aimPoint) {
        const ts = sim.turrets.find((t) => t.slotIndex === leadSlot);
        const pivotNow = turretPivotWorld(rt, sim, leadSlot);
        const targetAngle = Math.atan2(aimPoint.y - pivotNow.y, aimPoint.x - pivotNow.x);
        const aligned = ts ? Math.abs(angleDifference(targetAngle, ts.angle)) < this.bot.fireToleranceRad : false;
        if (aligned) {
          const d = Math.hypot(aimPoint.x - pivotNow.x, aimPoint.y - pivotNow.y);
          const reach = w ? maxFlightDistance(w) * 0.98 : 0;
          crew.pendingFire = d <= reach;
        }
      }
    }
  }

  private steerToward(crew: Crew, desiredHeading: number, dt: number): ChassisIntent {
    const sim = crew.sim;
    if (this.simTime < crew.reverseUntil) {
      return { drive: -1, turn: crew.reverseTurn, leftTrack: 0, rightTrack: 0 };
    }
    crew.checkTimer += dt;
    if (crew.checkTimer >= 0.6) {
      const moved = Math.hypot(sim.x - crew.checkPos.x, sim.y - crew.checkPos.y);
      crew.checkPos = { x: sim.x, y: sim.y };
      crew.checkTimer = 0;
      if (moved < 0.22) {
        crew.stuckCount += 1;
        crew.orbitDir = crew.orbitDir === 1 ? -1 : 1;
        crew.reverseUntil = this.simTime + 0.55;
        crew.reverseTurn = crew.stuckCount % 2 === 0 ? 1 : -1;
        return { drive: -1, turn: crew.reverseTurn, leftTrack: 0, rightTrack: 0 };
      }
      crew.stuckCount = 0;
    }
    // 可通行性探测：先为期望方向找安全偏移，再检查“当前车头前进方向”是否安全
    // （河流/岩浆等致命地形与墙体；绕圈/追击时不会自己走进河里或冲下桥）
    let safeHeading = desiredHeading;
    const lookAhead = 2.2;
    const offsets = [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.3, -2.3, Math.PI];
    let safe = false;
    for (const off of offsets) {
      const h = desiredHeading + off;
      const nx = sim.x + Math.cos(h) * lookAhead;
      const ny = sim.y + Math.sin(h) * lookAhead;
      if (this.probe.isPassable(nx, ny, 0.85, crew.side)) {
        safeHeading = h;
        safe = true;
        break;
      }
    }
    const ahead = Math.max(1.1, Math.abs(sim.hullV) * 0.55 + 1.0);
    const aheadSafe = this.probe.isPassable(
      sim.x + Math.cos(sim.hullAngle) * ahead,
      sim.y + Math.sin(sim.hullAngle) * ahead,
      0.85,
      crew.side,
    );
    const diff = angleDifference(safeHeading, sim.hullAngle);
    const turn = clamp(diff * 2.2, -1, 1);
    if (!safe || !aheadSafe) {
      // 车头前方危险：立刻刹停并转向安全方向；安全方向在身后时倒车脱离
      const drive = safe && Math.abs(diff) > 1.9 ? -0.8 : 0;
      return { drive, turn, leftTrack: 0, rightTrack: 0 };
    }
    const abs = Math.abs(diff);
    const drive = abs > 1.15 ? 0.15 : abs > 0.55 ? 0.6 : 1;
    return { drive, turn, leftTrack: 0, rightTrack: 0 };
  }

  private followPath(crew: Crew, goal: Point, dt: number, fallbackHeading: number | null): ChassisIntent {
    const drifted =
      crew.pathAnchor !== null &&
      Math.hypot(crew.sim.x - crew.pathAnchor.x, crew.sim.y - crew.pathAnchor.y) > 25;
    const goalKey = `${Math.round(goal.x / 6)},${Math.round(goal.y / 6)}`;
    const pathGoalChanged = crew.pathGoalKey !== goalKey;
    if (!crew.path || crew.pathIndex >= crew.path.length || drifted || pathGoalChanged) {
      const grids = this.ensurePathGrids();
      const grid = crew.side === 'player' ? grids.player : grids.enemy;
      crew.path = grid.findPath({ x: crew.sim.x, y: crew.sim.y }, goal);
      crew.pathAnchor = { x: crew.sim.x, y: crew.sim.y };
      crew.pathGoalKey = goalKey;
      crew.pathIndex = 1;
    }
    const path = crew.path!;
    let wp = path[crew.pathIndex] ?? goal;
    let d = Math.hypot(wp.x - crew.sim.x, wp.y - crew.sim.y);
    while (d < 1.8 && crew.pathIndex < path.length - 1) {
      crew.pathIndex += 1;
      wp = path[crew.pathIndex]!;
      d = Math.hypot(wp.x - crew.sim.x, wp.y - crew.sim.y);
    }
    const heading = Math.atan2(wp.y - crew.sim.y, wp.x - crew.sim.x);
    void fallbackHeading;
    return this.steerToward(crew, heading, dt);
  }

  private resolveWalls(crew: Crew): void {
    const sim = crew.sim;
    const res = this.probe.resolveHull(sim.x, sim.y, HULL_RADIUS, crew.side);
    let px = res.x;
    let py = res.y;
    let pushX = res.pushX;
    let pushY = res.pushY;
    let hit = res.hit;
    const baseRes = this.baseBattle.resolveHull(px, py, HULL_RADIUS);
    if (baseRes.hit) {
      px = baseRes.x;
      py = baseRes.y;
      pushX += baseRes.pushX;
      pushY += baseRes.pushY;
      hit = true;
    }
    if (hit) {
      const nl = Math.hypot(pushX, pushY);
      if (nl > 1e-8) {
        const ux = pushX / nl;
        const uy = pushY / nl;
        const vx = Math.cos(sim.hullAngle) * sim.hullV;
        const vy = Math.sin(sim.hullAngle) * sim.hullV;
        const into = vx * ux + vy * uy;
        if (into < 0) {
          const nvx = vx - into * ux;
          const nvy = vy - into * uy;
          sim.hullV = nvx * Math.cos(sim.hullAngle) + nvy * Math.sin(sim.hullAngle);
        }
      }
    }
    const b = innerBoundsOf(this.map);
    px = clamp(px, b.minX + HULL_RADIUS, b.maxX - HULL_RADIUS);
    py = clamp(py, b.minY + HULL_RADIUS, b.maxY - HULL_RADIUS);
    sim.x = px;
    sim.y = py;
  }

  private stepSeparate(): void {
    const alive = this.crews.filter((c) => this.isAlive(c));
    const MIN_DIST = 1.6;
    for (let i = 0; i < alive.length; i += 1) {
      for (let j = i + 1; j < alive.length; j += 1) {
        const a = alive[i]!;
        const b = alive[j]!;
        const dx = a.sim.x - b.sim.x;
        const dy = a.sim.y - b.sim.y;
        const d = Math.hypot(dx, dy);
        if (d >= MIN_DIST) continue;
        const push = (MIN_DIST - d) / 2;
        if (d < 1e-4) {
          a.sim.x += MIN_DIST / 2;
          b.sim.x -= MIN_DIST / 2;
        } else {
          a.sim.x += (dx / d) * push;
          a.sim.y += (dy / d) * push;
          b.sim.x -= (dx / d) * push;
          b.sim.y -= (dy / d) * push;
        }
        this.resolveWalls(a);
        this.resolveWalls(b);
      }
    }
  }

  private stepLethal(): void {
    for (const crew of this.crews) {
      if (!this.isAlive(crew)) continue;
      if (isLethalAtPoint(this.map, crew.sim.x, crew.sim.y)) {
        this.explodeTank(crew, null, true);
      }
    }
  }

  /* ───────────────────────── 武器开火 ───────────────────────── */

  private turretFiringAngle(crew: Crew, turretIndex: number, ts: { angle: number }, aimPoint: Point | null): number {
    const rt = crew.runtime!;
    let primary: { slotIndex: number } | null = null;
    for (const t of rt.turrets) {
      if (!t.weapon) continue;
      if (!primary || t.slotIndex < primary.slotIndex) primary = t;
    }
    if (!primary || primary.slotIndex === turretIndex) return ts.angle;
    const pivot = turretPivotWorld(rt, crew.sim, turretIndex);
    return convergeSecondaryWeaponAngle(ts.angle, pivot, aimPoint, DEFAULT_SECONDARY_WEAPON_CONVERGE).angle;
  }

  private stepTankWeapons(dt: number): void {
    const EPS = 1e-9;
    for (const crew of this.crews) {
      const rt = crew.runtime;
      if (!rt || !rt.alive) continue;
      const sim = crew.sim;
      const aimPoint = crew.pendingAim ?? null;
      const wantsFire = crew.pendingFire === true;
      // 星阶 / 星辉超载：缩短装填与射击间隔（与 GameSim 同口径）
      const cadence = starReloadMultiplier(rt.starLevel, rt.overdriveActive);

      // 蓄力共享冷却 / 弹库补弹（与 GameSim 同口径）
      if (rt.chargeCooldown > EPS) {
        rt.chargeCooldown = Math.max(0, rt.chargeCooldown - dt);
        if (rt.chargeCooldown <= EPS) {
          rt.chargeCooldown = 0;
          rt.chargeAmmo = rt.chargeAmmoMax;
        }
      }
      if (this.chargeEnabled && crew.tactic.charge === true) {
        this.stepCrewCharge(crew, dt, cadence, wantsFire && aimPoint !== null);
      }

      for (const turret of rt.turrets) {
        const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex) ?? null;
        if (turret.reloadLeft > EPS) {
          turret.reloadLeft = Math.max(0, turret.reloadLeft - dt);
          if (turret.reloadLeft <= EPS) {
            turret.reloadLeft = 0;
            turret.ammo = turret.weapon ? turret.weapon.magazineSize : 0;
            turret.cooldown = 0;
          }
        } else if (turret.cooldown > EPS) {
          turret.cooldown = Math.max(0, turret.cooldown - dt);
          if (turret.cooldown <= EPS) turret.cooldown = 0;
        }
        // 平台蓄力期间所有武器停火，等待统一齐射
        if (rt.chargeActive) continue;
        if (!turret.weapon || !ts || !wantsFire) continue;
        if (turret.reloadLeft > EPS || turret.cooldown > EPS || turret.ammo <= 0) continue;

        const w = turret.weapon;
        const pivot = turretPivotWorld(rt, sim, turret.slotIndex);
        const muzzleLocal = WEAPON_MODELS[w.id].muzzle;
        const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * rt.cellsPerMaster);
        const fireAngle = this.turretFiringAngle(crew, turret.slotIndex, ts, aimPoint);
        const spreadRad = degToRad((this.rng() * 2 - 1) * w.spreadDeg);
        const shotAngle = fireAngle + spreadRad;
        const x = pivot.x + Math.cos(fireAngle) * muzzleDist;
        const y = pivot.y + Math.sin(fireAngle) * muzzleDist;
        const v0 = w.muzzleVelocity;

        this.shells.push({
          ownerSide: crew.side,
          ownerUnitId: crew.id,
          slotIndex: turret.slotIndex,
          weaponId: w.id,
          weapon: w,
          x,
          y,
          vx: Math.cos(shotAngle) * v0,
          vy: Math.sin(shotAngle) * v0,
          traveled: 0,
          maxDistance: maxFlightDistance(w),
        });
        turret.ammo -= 1;
        crew.shots += 1;
        this.stats.shots[crew.side] += 1;
        const rec = this.currentDeployment(crew);
        if (rec) rec.shots += 1;
        if (turret.ammo <= 0) {
          const reloadTime = Math.max(0, w.reloadTime * cadence);
          turret.reloadLeft = reloadTime;
          if (reloadTime <= 0) turret.ammo = w.magazineSize;
        } else {
          turret.cooldown = Math.max(0, w.fireInterval * cadence);
        }
      }
    }
  }

  /** 副武器 / 主武器协同惩罚对蓄力节奏的放大系数（与 GameSim 同口径） */
  private chargeRateScaleOf(turret: { weapon: WeaponSpec | null; weaponId: WeaponKind | null }): number {
    if (!turret.weapon || !turret.weaponId) return 1;
    const base = WEAPON_CATALOG[turret.weaponId];
    return chargeRateScale(base.fireInterval, turret.weapon.fireInterval);
  }

  /**
   * 蓄力战术状态机（简化版 GameSim 平台蓄力）：
   * - 有目标且蓄力弹库可用时开始蓄力，平台所有武器同帧充能；
   * - 蓄满 / 目标丢失时释放各自弹幕（满蓄档按 ratio 计算弹丸数）；
   * - 释放后消耗 1 发蓄力弹，进入共享冷却；冷却期间继续普通射击。
   * 与 GameSim 的差异：团队溢出星转移窗口、蓄力事件提示未进入本模拟层（只影响表现，不影响数值）。
   */
  private stepCrewCharge(crew: Crew, dt: number, cadence: number, wantsCharge: boolean): void {
    const rt = crew.runtime;
    if (!rt) return;
    const chargeTurrets = rt.turrets.filter((t) => t.weapon && getTurretChargeSpec(t.weaponId));
    if (chargeTurrets.length === 0) {
      this.cancelCrewCharge(rt);
      return;
    }
    if (rt.chargeActive) {
      if (!wantsCharge) {
        this.releaseCrewCharge(crew, cadence);
        return;
      }
      rt.charge = Math.min(rt.chargeDuration, rt.charge + dt);
      if (rt.charge >= rt.chargeDuration - 1e-9) {
        rt.chargeFullHeld += dt;
        if (rt.chargeFullHeld >= rt.chargeFullHoldLimit - 1e-9) this.releaseCrewCharge(crew, cadence);
      }
      return;
    }
    if (!wantsCharge || rt.chargeAmmo <= 0 || rt.chargeCooldown > 1e-9) return;
    let duration = 0;
    let fullHold = 0;
    for (const turret of chargeTurrets) {
      const spec = getTurretChargeSpec(turret.weaponId)!;
      const rateScale = this.chargeRateScaleOf(turret);
      duration = Math.max(duration, spec.chargeTime / rateScale);
      fullHold = Math.max(fullHold, spec.fullHoldTime);
    }
    if (duration <= 0) return;
    rt.chargeActive = true;
    rt.charge = Math.min(duration, dt);
    rt.chargeDuration = duration;
    rt.chargeFullHoldLimit = Math.max(0.05, fullHold);
    rt.chargeFullHeld = 0;
    rt.chargeHeld = true;
  }

  /** 释放平台蓄力齐射（每门武器按各自蓄力参数发射弹幕） */
  private releaseCrewCharge(crew: Crew, cadence: number): void {
    const rt = crew.runtime;
    if (!rt) return;
    const chargeElapsed = rt.charge;
    let fired = false;
    let sharedCooldown = 0;
    if (chargeElapsed >= TURRET_CHARGE_MIN_HOLD) {
      for (const turret of rt.turrets) {
        const w = turret.weapon;
        if (!w) continue;
        const spec = getTurretChargeSpec(turret.weaponId);
        if (!spec) continue;
        const ts = crew.sim.turrets.find((t) => t.slotIndex === turret.slotIndex);
        if (!ts) continue;
        const rateScale = this.chargeRateScaleOf(turret);
        const turretDuration = Math.max(1e-9, spec.chargeTime / rateScale);
        const ratio = Math.min(1, Math.max(0, chargeElapsed / turretDuration));
        const shots = Math.max(spec.minShots, chargeShotCountByRatio(spec, ratio));
        const pivot = turretPivotWorld(rt, crew.sim, turret.slotIndex);
        const muzzleLocal = WEAPON_MODELS[w.id].muzzle;
        const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * rt.cellsPerMaster);
        const fireAngle = this.turretFiringAngle(crew, turret.slotIndex, ts, crew.pendingAim);
        const x = pivot.x + Math.cos(fireAngle) * muzzleDist;
        const y = pivot.y + Math.sin(fireAngle) * muzzleDist;
        const salvoWeapon: WeaponSpec = {
          ...w,
          damage: w.damage * spec.damageScale,
          penetration: w.penetration * spec.penetrationScale,
          muzzleVelocity: w.muzzleVelocity * spec.speedScale,
        };
        const offsets = chargeFanOffsets(shots, spec.spreadDeg, true, undefined, spec.pattern);
        for (const offset of offsets) {
          const angle = fireAngle + offset;
          this.shells.push({
            ownerSide: crew.side,
            ownerUnitId: crew.id,
            slotIndex: turret.slotIndex,
            weaponId: w.id,
            weapon: salvoWeapon,
            x,
            y,
            vx: Math.cos(angle) * salvoWeapon.muzzleVelocity,
            vy: Math.sin(angle) * salvoWeapon.muzzleVelocity,
            traveled: 0,
            maxDistance: maxFlightDistance(salvoWeapon),
          });
        }
        crew.shots += shots;
        this.stats.shots[crew.side] += shots;
        const rec = this.currentDeployment(crew);
        if (rec) rec.shots += shots;
        sharedCooldown = Math.max(sharedCooldown, (spec.cooldown * cadence) / rateScale);
        fired = true;
      }
    }
    if (fired) {
      rt.chargeAmmo = Math.max(0, rt.chargeAmmo - 1);
      rt.chargeCooldown = Math.max(0.05, sharedCooldown);
      rt.chargeCooldownDuration = rt.chargeCooldown;
    }
    this.cancelCrewCharge(rt);
  }

  private cancelCrewCharge(rt: TankRuntime): void {
    rt.charge = 0;
    rt.chargeDuration = 0;
    rt.chargeFullHoldLimit = 0;
    rt.chargeActive = false;
    rt.chargeFullHeld = 0;
  }

  private stepBaseTurrets(dt: number): void {
    if (!this.baseEnabled) return;
    const targets: BaseTurretTarget[] = this.crews
      .filter((c) => this.isAlive(c))
      .map((c) => ({ id: c.id, side: c.side, x: c.sim.x, y: c.sim.y, alive: true }));
    const shots = this.baseBattle.step(dt, targets, this.rng);
    for (const s of shots) {
      this.shells.push({
        ownerSide: s.ownerSide,
        ownerUnitId: `base-${s.ownerSide}`,
        slotIndex: -1 - s.turretIndex,
        baseTurretIndex: s.turretIndex,
        weaponId: s.weaponId,
        weapon: s.weapon,
        x: s.x,
        y: s.y,
        vx: s.vx,
        vy: s.vy,
        traveled: s.traveled,
        maxDistance: s.maxDistance,
      });
    }
  }

  /* ───────────────────────── 弹道推进与命中 ───────────────────────── */

  private stepShells(dt: number): void {
    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const sh = this.shells[i];
      if (!sh) continue;
      const nx = sh.x + sh.vx * dt;
      const ny = sh.y + sh.vy * dt;
      const segLen = Math.hypot(nx - sh.x, ny - sh.y);
      if (segLen <= 1e-9) continue;

      const wallHit = this.probe.raycastBulletWallHit(sh.x, sh.y, nx, ny, sh.ownerSide);
      const tWall = wallHit === null ? Number.POSITIVE_INFINITY : wallHit.distance / segLen;
      const turretHit = this.baseBattle.resolveTurretHit(sh.ownerSide, sh.x, sh.y, nx, ny);
      const tTurret = turretHit === null ? Number.POSITIVE_INFINITY : turretHit.t;
      const baseHit = this.baseBattle.resolveShellHit(sh.ownerSide, sh.x, sh.y, nx, ny);
      const tBase = baseHit === null ? Number.POSITIVE_INFINITY : baseHit.t;

      let tHit: number | null = null;
      let hitCrew: Crew | null = null;
      for (const target of this.crews) {
        if (target.side === sh.ownerSide || !this.isAlive(target)) continue;
        const t = segmentCircleT(sh.x, sh.y, nx, ny, target.sim.x, target.sim.y, HIT_RADIUS);
        if (t !== null && (tHit === null || t < tHit)) {
          tHit = t;
          hitCrew = target;
        }
      }

      // 塔顶炮塔优先结算（与 GameSim 同逻辑）
      const wall = wallHit?.wall ?? null;
      let resolvedTurret = turretHit;
      let resolvedTTurret = tTurret;
      let wallIsTurretTower = false;
      if (wall !== null && wall.shape === 'circle') {
        const onTower = this.baseBattle.turretOnTower(sh.ownerSide, wall.x, wall.y);
        if (onTower) {
          const dx = nx - sh.x;
          const dy = ny - sh.y;
          const toX = onTower.mount.x - sh.x;
          const toY = onTower.mount.y - sh.y;
          const along = (toX * dx + toY * dy) / segLen;
          const perp = Math.abs(toX * dy - toY * dx) / segLen;
          if (along > 0 && perp <= onTower.spec.hitRadius) {
            const tAlong = along / segLen;
            resolvedTurret = {
              side: onTower.side,
              turretIndex: onTower.turretIndex,
              t: tAlong,
              x: sh.x + (dx / segLen) * along,
              y: sh.y + (dy / segLen) * along,
            };
            resolvedTTurret = tAlong;
            wallIsTurretTower = true;
          }
        }
      }
      const turretFirst =
        resolvedTurret !== null &&
        Number.isFinite(resolvedTTurret) &&
        (tWall > resolvedTTurret || wallIsTurretTower) &&
        resolvedTTurret <= tBase &&
        (tHit === null || resolvedTTurret <= tHit);

      if (turretFirst && resolvedTurret !== null) {
        const distAtHit = sh.traveled + resolvedTTurret * segLen;
        const out = this.baseBattle.applyTurretHit(
          resolvedTurret.side,
          resolvedTurret.turretIndex,
          sh.weapon,
          distAtHit,
        );
        const owner = this.crews.find((c) => c.id === sh.ownerUnitId);
        if (out.damageTaken > 0) {
          this.stats.baseDamage[sh.ownerSide] += out.damageTaken;
          if (owner) {
            owner.damage += out.damageTaken;
            const rec = this.currentDeployment(owner);
            if (rec) rec.damage += out.damageTaken;
          }
        }
        if (out.destroyedNow) {
          this.stats.turretKills[sh.ownerSide] += 1;
          if (owner) owner.turretKills += 1;
        }
        this.shells.splice(i, 1);
        continue;
      }

      if (tWall <= 1 && tWall <= tBase && (tHit === null || tWall <= tHit)) {
        if (wall) {
          const state = this.wallStates.get(wall.id);
          if (state && state.alive && state.destructible) {
            const hit = evaluateHit(sh.weapon, state.defense, { distance: sh.traveled + tWall * segLen });
            const dmg = Math.max(0, Number.isFinite(hit.damage) ? hit.damage : 0);
            state.hp = Math.max(0, state.hp - dmg);
            if (state.hp <= 0) {
              state.alive = false;
              this.probe.markDestroyed(state.id);
              this.map.walls = this.map.walls.filter((w) => w.id !== state.id);
            }
          }
        }
        this.shells.splice(i, 1);
        continue;
      }

      if (baseHit !== null && tBase <= 1 && tBase <= tTurret && (tHit === null || tBase <= tHit)) {
        const distAtHit = sh.traveled + tBase * segLen;
        const out = this.baseBattle.applyWeaponHit(baseHit.side, sh.weapon, distAtHit);
        const owner = this.crews.find((c) => c.id === sh.ownerUnitId);
        if (out.damageTaken > 0) {
          this.stats.baseDamage[sh.ownerSide] += out.damageTaken;
          if (owner) {
            owner.baseDamage += out.damageTaken;
            const rec = this.currentDeployment(owner);
            if (rec) rec.baseDamage += out.damageTaken;
          }
        }
        this.shells.splice(i, 1);
        if (out.destroyedNow) {
          this.shells = [];
          return;
        }
        continue;
      }

      if (tHit !== null && hitCrew !== null) {
        const target = hitCrew;
        const targetRt = target.runtime!;
        // 转盘探测器拦截（与 GameSim 同逻辑）
        const targetDet = targetRt.detector;
        if (targetDet && isDetectorOperational(targetDet.state)) {
          const ux = (nx - sh.x) / segLen;
          const uy = (ny - sh.y) / segLen;
          const rx = target.sim.x - sh.x;
          const ry = target.sim.y - sh.y;
          const along = rx * ux + ry * uy;
          const perp = Math.abs(rx * uy - ry * ux);
          const detRadius = Math.max(0, targetDet.spec.hitRadius);
          if (along > 0 && perp <= detRadius + 1e-9) {
            const entry = Math.max(0, along - Math.sqrt(Math.max(0, detRadius * detRadius - perp * perp)));
            const hitDist = Math.min(entry, segLen);
            const out = applyWeaponHitToDetector(
              targetDet.state,
              targetDet.spec,
              sh.weapon,
              sh.traveled + hitDist,
            );
            this.shells.splice(i, 1);
            if (out.destroyedNow) {
              targetRt.assembled = assembleUnit({ ...targetRt.blueprint, detector: null });
              this.syncDynamics(target);
            }
            continue;
          }
        }

        const distAtHit = sh.traveled + tHit * segLen;
        // 3v3 多车集火惩罚：标准炮在三人编队中的单发伤害 ×0.90；1v1 / 2v2 不生效
        const teamStandardScale = this.teamSize >= 3 && sh.weapon.id === 'standard-cannon' ? 0.9 : 1;
        const out = applyWeaponHitToHull(
          targetRt.life,
          sh.weapon,
          targetRt.assembled.summary.frontDefense,
          distAtHit,
          teamStandardScale * (targetRt.chargeActive ? TURRET_CHARGE_HIT_VULNERABILITY : 1),
        );
        if (out.damageTaken > 0) {
          target.lastHitBy = sh.ownerUnitId;
          const owner = this.crews.find((c) => c.id === sh.ownerUnitId);
          if (sh.baseTurretIndex === undefined) {
            this.stats.hits[sh.ownerSide] += 1;
            this.stats.damage[sh.ownerSide] += out.damageTaken;
            if (owner) {
              owner.hits += 1;
              owner.damage += out.damageTaken;
              const rec = this.currentDeployment(owner);
              if (rec) {
                rec.hits += 1;
                rec.damage += out.damageTaken;
              }
            }
          }
        }
        this.shells.splice(i, 1);
        if (out.coreDestroyedNow) this.explodeTank(target, sh.ownerUnitId);
        continue;
      }

      sh.x = nx;
      sh.y = ny;
      sh.traveled += segLen;
      if (sh.traveled >= sh.maxDistance) this.shells.splice(i, 1);
    }
  }

  /* ───────────────────────── 结果汇总 ───────────────────────── */

  private result(): TeamSimResult {
    const tankHp = { player: 0, enemy: 0 };
    const tanksAlive = { player: 0, enemy: 0 };
    const tanksDeployed = { player: 0, enemy: 0 };
    const tanksLost = { player: 0, enemy: 0 };
    const tanksTotal = { player: 0, enemy: 0 };
    const starLevelSum = { player: 0, enemy: 0 };
    for (const c of this.crews) {
      tanksTotal[c.side] += c.garage.length;
      tanksDeployed[c.side] += c.nextTankIndex;
      tanksLost[c.side] += c.deaths;
      if (this.isAlive(c)) {
        tanksAlive[c.side] += 1;
        tankHp[c.side] += c.runtime!.life.hp;
        starLevelSum[c.side] += c.runtime!.starLevel;
      }
    }
    const baseHp = {
      player: this.baseEnabled ? this.baseBattle.bases.player.hp : 0,
      enemy: this.baseEnabled ? this.baseBattle.bases.enemy.hp : 0,
    };
    const baseTurretsAlive = {
      player: this.baseEnabled ? this.baseBattle.bases.player.turrets.filter((t) => t.alive).length : 0,
      enemy: this.baseEnabled ? this.baseBattle.bases.enemy.turrets.filter((t) => t.alive).length : 0,
    };
    const players: PlayerResult[] = this.crews.map((c) => ({
      side: c.side,
      index: c.playerIndex,
      name: c.name,
      tactic: c.tactic.id,
      garage: c.garage.map((g) => g.name),
      deployed: c.nextTankIndex,
      remaining: c.garage.length - c.nextTankIndex + (this.isAlive(c) ? 1 : 0),
      exhausted: c.exhausted,
      kills: c.kills,
      deaths: c.deaths,
      damage: Math.round(c.damage),
      baseDamage: Math.round(c.baseDamage),
      turretKills: c.turretKills,
      deployments: c.deployments.map((d) => ({ ...d, damage: Math.round(d.damage), baseDamage: Math.round(d.baseDamage) })),
    }));
    return {
      winner: this.winner ?? 'draw',
      reason: this.winReason ?? 'timeout',
      time: Math.round(this.simTime * 100) / 100,
      playersPerSide: this.playersPerSide,
      kills: { ...this.stats.kills },
      deaths: { ...this.stats.deaths },
      tanksTotal,
      tanksDeployed,
      tanksLost,
      tanksAlive,
      tankHp: { player: Math.round(tankHp.player), enemy: Math.round(tankHp.enemy) },
      baseHp: { player: Math.round(baseHp.player), enemy: Math.round(baseHp.enemy) },
      baseMaxHp: this.baseSpec.maxHp,
      baseTurretsAlive,
      shots: { ...this.stats.shots },
      hits: { ...this.stats.hits },
      damage: { player: Math.round(this.stats.damage.player), enemy: Math.round(this.stats.damage.enemy) },
      baseDamage: { player: Math.round(this.stats.baseDamage.player), enemy: Math.round(this.stats.baseDamage.enemy) },
      turretKills: { ...this.stats.turretKills },
      firstKillTime: this.stats.firstKillTime >= 0 ? Math.round(this.stats.firstKillTime * 100) / 100 : -1,
      explosions: this.stats.explosions,
      starPickups: { ...this.stats.starPickups },
      starOverdrives: { ...this.stats.starOverdrives },
      starLevelSum,
      starsEnabled: this.starsEnabled,
      chargeEnabled: this.chargeEnabled,
      players,
    };
  }
}
