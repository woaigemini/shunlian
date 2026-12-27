/**
 * 星阶系统（本局内的“等级经济”机制）
 *
 * 目标：让地图四角与中心区域从“无用途空地”变成有争夺价值的资源点，
 * 同时不破坏现有战斗平衡。
 *
 * 规则总览
 * - 星位：每张地图四角各有一个星位（左右严格镜像、保证双方各有一个近角），外加一个地图中心星位。
 * - 刷新：开局 20s 首刷（首轮必出，便于玩家理解机制）；
 *   之后每 10s 判定一次，60% 概率成对刷新。
 *   星按“西北+东南 / 西南+东北 / 地图中心单星”三轮循环刷新，
 *   全图同时最多存在 2 颗。
 *   一对星全部消失（被拾取或 45s 超时）后，间隔 15s 进入下一轮。该节奏即“刷新 CD”。
 * - 拾取：车体中心进入 1.4 格拾取半径即拾取；星不阻挡移动与弹道。
 * - 星阶：每颗星 +1 星阶，本局内永久保留（非临时 Buff），最高 3 星。
 *   每颗星只属于拾取它的那台坦克：死亡时该坦克的全部星阶掉落并立即消失，
 *   不可被任何单位拾取。
 * - 满星溢出：3 星后再次拾取星时——
 *   1) 单人 / 无队友：立即获得 30s“星辉超载”临时加成
 *      （重复拾取仅刷新持续时间，不叠加）；
 *   2) 团队模式：获得 20s 转移窗口，期间可把溢出星转移给队友
 *      （队友 +1 永久星阶，队友满星则转为队友的超载）。
 *      窗口结束未转移则自动转为持有者的“星辉超载”。
 *
 * 数值平衡口径（每星乘法叠乘）
 * - 最大生命 +4% / 星：3 星 +12.5%（1 星不改变重炮 2 发阈值，2 星起重炮需 3 发；
 *   标准炮始终 5 发击毁阈值不变）；
 * - 装填与射击间隔 ×0.96 / 星：3 星 -11.5% 射击节奏；
 * - 极速 / 加速度 / 车体转向 ×1.04 / 星：3 星 +12.5%；
 * - 炮塔平台转速 ×1.05 / 星：3 星 +15.8%。
 * 3 星综合战力约 +45%，但需要连续跑三次地图角落并保持不死，死亡即全部丢失，
 * 因此高星是“高风险高回报”的领先兑现手段，而不是无代价滚雪球。
 * 满星溢出只给 30s、约半星强度的临时超载，边际收益明显低于一颗永久星，
 * 鼓励把溢出星让给队友。
 */

import {
  BORDER_THICKNESS,
  DEFAULT_CLEARANCE_RADIUS,
  isLethalAtPoint,
  isPassableAt,
  type MapState,
  type Point,
} from '../mapModel';

/* ───────────── 常量与数值 ───────────── */

export const STAR_MAX_LEVEL = 3;
export type StarLevel = 0 | 1 | 2 | 3;

export const STAR_RULES = {
  /** 开局后首次刷新判定时间（秒） */
  firstRollDelay: 20,
  /** 未刷出后的重试间隔（秒） */
  retryInterval: 10,
  /** 单次刷新判定概率（首轮必出，不受此值影响） */
  spawnChance: 0.6,
  /** 首轮是否必出（新手引导：让玩家第一波一定能看到星） */
  firstSpawnGuaranteed: true,
  /** 单颗星在地图上的存在时间（秒）：覆盖中坦从出生点跑到角落的约 25s 单程 */
  starLifetime: 45,
  /** 一对星全部消失后，到下一轮刷新的冷却（秒） */
  nextPairDelay: 15,
  /** 拾取半径（格） */
  pickupRadius: 1.4,
  /** 团队模式：溢出星可转移窗口（秒） */
  overflowTransferWindow: 20,
  /** 星辉超载持续时间（秒） */
  overdriveDuration: 30,
  /** 全图同时存在的星上限（一对） */
  maxActiveStars: 2,
} as const;

/** 每星永久加成（乘法叠乘） */
export const STAR_PER_LEVEL = {
  maxHp: 1.04,
  /** 装填时间 / 射击间隔的倍率（<1 = 更快） */
  reload: 0.96,
  /** 极速 / 加速度 / 车体转向倍率 */
  hullSpeed: 1.04,
  /** 炮塔平台转速倍率 */
  turretSpeed: 1.05,
} as const;

/** 满星溢出的临时超载：只提升射速与机动，不改变血量上限，避免临时血量阈值抖动 */
export const STAR_OVERDRIVE = {
  reload: 0.94,
  hullSpeed: 1.06,
  turretSpeed: 1.08,
} as const;

/* ───────────── 类型 ───────────── */

export interface StarSite {
  index: number;
  /** 0 = 西北 + 东南对角；1 = 西南 + 东北对角；2 = 地图中心单独刷新 */
  pair: 0 | 1 | 2;
  x: number;
  y: number;
}

export interface StarPickup {
  id: string;
  siteIndex: number;
  pair: 0 | 1 | 2;
  x: number;
  y: number;
  spawnedAt: number;
  expiresAt: number;
}

export interface StarPickupCollect {
  pickup: StarPickup;
  /** 拾取者标识（GameSim 中为 TankKey；纯系统测试可为任意字符串） */
  ownerId: string;
}

export type StarFieldEvent =
  | { type: 'starSpawn'; pickup: StarPickup }
  | { type: 'starExpire'; pickup: StarPickup };

export interface StarTankContact {
  id: string;
  x: number;
  y: number;
  alive: boolean;
}

/* ───────────── 数值工具 ───────────── */

export function normalizeStarLevel(level: number): StarLevel {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(STAR_MAX_LEVEL, Math.floor(level))) as StarLevel;
}

export function starMaxHpMultiplier(level: number): number {
  return Math.pow(STAR_PER_LEVEL.maxHp, normalizeStarLevel(level));
}

export function starReloadMultiplier(level: number, overdrive = false): number {
  return Math.pow(STAR_PER_LEVEL.reload, normalizeStarLevel(level)) * (overdrive ? STAR_OVERDRIVE.reload : 1);
}

export function starHullSpeedMultiplier(level: number, overdrive = false): number {
  return Math.pow(STAR_PER_LEVEL.hullSpeed, normalizeStarLevel(level)) * (overdrive ? STAR_OVERDRIVE.hullSpeed : 1);
}

export function starTurretSpeedMultiplier(level: number, overdrive = false): number {
  return Math.pow(STAR_PER_LEVEL.turretSpeed, normalizeStarLevel(level)) * (overdrive ? STAR_OVERDRIVE.turretSpeed : 1);
}

/* ───────────── 星位生成 ───────────── */

type CornerId = 'NW' | 'SW';

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 确定性刷新骰子：仅依赖地图 id 与判定序号，
 * P2P 双方无需交换随机数也能得到相同结果。
 * 返回 [0, 1)。
 */
export function deterministicStarRoll(seq: number, mapId: string): number {
  let h = hashString(mapId);
  h ^= Math.imul(seq + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function distanceToNearestSpawn(spawns: readonly Point[], x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const spawn of spawns) best = Math.min(best, Math.hypot(x - spawn.x, y - spawn.y));
  return best;
}

/**
 * 在指定角落区域寻找一个“尽可能靠角、可通行、离双方出生点足够远”的星位。
 * 找不到满足距离约束的点时放宽距离约束；仍找不到则退到最近可通行点，
 * 保证每张图 / 自定义图都有星位。
 */
function findCornerPoint(map: MapState, corner: CornerId, spawns: readonly Point[]): Point {
  const inset = Math.max(BORDER_THICKNESS + 2.4, Math.min(map.width, map.height) * 0.055);
  const searchSpan = Math.min(map.width, map.height) * 0.32;
  const isTop = corner === 'NW';
  const minX = BORDER_THICKNESS + 1.2;
  const maxX = Math.min(map.width - BORDER_THICKNESS - 1.2, minX + searchSpan);
  const innerMinY = BORDER_THICKNESS + 1.2;
  const innerMaxY = map.height - BORDER_THICKNESS - 1.2;
  const minY = isTop ? innerMinY : Math.max(innerMinY, innerMaxY - searchSpan);
  const maxY = isTop ? Math.min(innerMaxY, innerMinY + searchSpan) : innerMaxY;
  const idealX = minX + Math.max(0, inset - BORDER_THICKNESS - 1.2);
  const insetOffset = Math.max(0, inset - BORDER_THICKNESS - 1.2);
  const idealY = isTop ? minY + insetOffset : maxY - insetOffset;

  const minSpawnDistance = Math.min(65, Math.min(map.width, map.height) * 0.28);
  let best: { point: Point; score: number } | null = null;
  let relaxedBest: { point: Point; score: number } | null = null;
  const step = 1.5;

  for (let y = minY; y <= maxY; y += step) {
    for (let x = minX; x <= maxX; x += step) {
      if (isLethalAtPoint(map, x, y)) continue;
      if (!isPassableAt(map, x, y, DEFAULT_CLEARANCE_RADIUS + 0.15)) continue;
      // 星位不能离任何一方出生点太近，否则失去“深入角落”的风险收益意义
      const spawnDistance = distanceToNearestSpawn(spawns, x, y);
      const score = Math.hypot((x - idealX) / (searchSpan || 1), (y - idealY) / (searchSpan || 1));
      const candidate = { point: { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }, score };
      if (!relaxedBest || score < relaxedBest.score) relaxedBest = candidate;
      if (spawnDistance >= minSpawnDistance && (!best || score < best.score)) best = candidate;
    }
  }

  if (best) return best.point;
  if (relaxedBest) return relaxedBest.point;

  // 角落区域完全不可通行（自定义地图）：退到角落理想点附近最近的合法点
  for (let y = minY; y <= maxY; y += 2) {
    for (let x = minX; x <= maxX; x += 2) {
      if (isPassableAt(map, x, y, DEFAULT_CLEARANCE_RADIUS)) return { x, y };
    }
  }
  return { x: idealX, y: idealY };
}

/** 地图中心星位：优先正中心，必要时沿中心向外找最近的可通行点 */
function findCenterPoint(map: MapState): Point {
  const cx = map.width / 2;
  const cy = map.height / 2;
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  if (!isLethalAtPoint(map, cx, cy) && isPassableAt(map, cx, cy, DEFAULT_CLEARANCE_RADIUS)) {
    return { x: round(cx), y: round(cy) };
  }
  const step = 1.6;
  const maxRadius = Math.min(map.width, map.height) * 0.18;
  for (let radius = step; radius <= maxRadius; radius += step) {
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      if (
        x <= BORDER_THICKNESS ||
        y <= BORDER_THICKNESS ||
        x >= map.width - BORDER_THICKNESS ||
        y >= map.height - BORDER_THICKNESS
      ) {
        continue;
      }
      if (!isLethalAtPoint(map, x, y) && isPassableAt(map, x, y, DEFAULT_CLEARANCE_RADIUS)) {
        return { x: round(x), y: round(y) };
      }
    }
  }
  return { x: round(cx), y: round(cy) };
}

/**
 * 为一张地图生成 5 个星位（四角 + 中心）：
 * - index 0：西北（pair 0）；index 3：东南（pair 0）；
 * - index 1：西南（pair 1）；index 2：东北（pair 1）；
 * - index 4：地图中心（pair 2，单独刷新，双方等距）。
 * 每轮只刷一个对角对；中心星每第三轮刷新一次，
 * 让地图中间也成为有争夺价值的资源点。
 */
export function buildStarSites(map: MapState): StarSite[] {
  const spawns = [map.player, map.enemy].filter(
    (p): p is Point => p !== null,
  );
  const topLeft = findCornerPoint(map, 'NW', spawns);
  const bottomLeft = findCornerPoint(map, 'SW', spawns);
  const center = findCenterPoint(map);
  const mirrorX = (x: number): number => Math.round((map.width - x) * 1000) / 1000;
  return [
    { index: 0, pair: 0, x: topLeft.x, y: topLeft.y },
    { index: 1, pair: 1, x: bottomLeft.x, y: bottomLeft.y },
    { index: 2, pair: 1, x: mirrorX(bottomLeft.x), y: bottomLeft.y },
    { index: 3, pair: 0, x: mirrorX(topLeft.x), y: topLeft.y },
    { index: 4, pair: 2, x: center.x, y: center.y },
  ];
}

/* ───────────── 星场运行时 ───────────── */

/**
 * 星场（纯逻辑，无 DOM / 随机源依赖）：
 * - GameSim 每帧调用 step(time) 处理刷新与超时；
 * - collectAll(time, tanks) 结算拾取（最近者优先，同距按传入顺序）；
 * - 所有随机均来自 deterministicStarRoll，P2P 锁步双方结果一致。
 */
export class StarField {
  readonly sites: StarSite[];
  private readonly mapId: string;
  private pickups: StarPickup[] = [];
  private nextRollAt: number;
  private rollSeq = 0;
  private nextPair: 0 | 1 | 2 = 0;
  private serial = 0;

  constructor(map: MapState) {
    this.mapId = map.id || map.biome;
    this.sites = buildStarSites(map);
    this.nextRollAt = STAR_RULES.firstRollDelay;
  }

  /** 当前地图上存在的星（只读视图） */
  get activePickups(): readonly StarPickup[] {
    return this.pickups;
  }

  /** 下一次刷新判定时间（秒，对局时间轴） */
  get nextSpawnAt(): number {
    return this.nextRollAt;
  }

  /** 本轮将刷新哪个星位（0/1 对角、2 中心），供调试与测试读取 */
  get nextPairIndex(): 0 | 1 | 2 {
    return this.nextPair;
  }

  reset(): void {
    this.pickups = [];
    this.nextRollAt = STAR_RULES.firstRollDelay;
    this.rollSeq = 0;
    this.nextPair = 0;
    this.serial = 0;
  }

  /**
   * 推进刷新 / 超时，返回本帧产生的星场事件。
   * 注意：时间使用对局累计时间 simTime 秒。
   */
  step(time: number): StarFieldEvent[] {
    const events: StarFieldEvent[] = [];
    const expired = this.pickups.filter((p) => time >= p.expiresAt);
    if (expired.length > 0) {
      this.pickups = this.pickups.filter((p) => time < p.expiresAt);
      for (const pickup of expired) events.push({ type: 'starExpire', pickup });
      if (this.pickups.length === 0) this.nextRollAt = time + STAR_RULES.nextPairDelay;
    }

    if (this.pickups.length === 0 && time >= this.nextRollAt) {
      const seq = this.rollSeq;
      this.rollSeq += 1;
      const guaranteed = seq === 0 && STAR_RULES.firstSpawnGuaranteed;
      const roll = deterministicStarRoll(seq, this.mapId);
      if (guaranteed || roll < STAR_RULES.spawnChance) {
        for (const pickup of this.spawnPair(time)) events.push({ type: 'starSpawn', pickup });
      } else {
        this.nextRollAt = time + STAR_RULES.retryInterval;
      }
    }
    return events;
  }

  /** 立即刷新当前星位（对角对或中心单星；供 step 命中时与测试 / 调试使用） */
  spawnPair(time: number): StarPickup[] {
    if (this.pickups.length >= STAR_RULES.maxActiveStars) return [];
    const pair = this.nextPair;
    this.nextPair = pair === 0 ? 1 : pair === 1 ? 2 : 0;
    const created: StarPickup[] = [];
    for (const site of this.sites.filter((s) => s.pair === pair)) {
      this.serial += 1;
      const pickup: StarPickup = {
        id: `${this.mapId}-star-${this.serial}`,
        siteIndex: site.index,
        pair: site.pair,
        x: site.x,
        y: site.y,
        spawnedAt: time,
        expiresAt: time + STAR_RULES.starLifetime,
      };
      this.pickups.push(pickup);
      created.push(pickup);
    }
    return created;
  }

  /**
   * 结算拾取：所有存活坦克按距离竞争，最近者拾取；
   * 同距按传入数组顺序（GameSim 中玩家优先）。
   * 允许同一帧拾取两颗不同位置的星。
   */
  collectAll(time: number, tanks: readonly StarTankContact[]): StarPickupCollect[] {
    const results: StarPickupCollect[] = [];
    let remaining = [...this.pickups];

    for (;;) {
      let best: { pickup: StarPickup; ownerId: string; ownerIndex: number; distance: number } | null = null;
      for (const pickup of remaining) {
        for (let i = 0; i < tanks.length; i += 1) {
          const tank = tanks[i];
          if (!tank.alive) continue;
          const distance = Math.hypot(tank.x - pickup.x, tank.y - pickup.y);
          if (distance > STAR_RULES.pickupRadius) continue;
          const closer = best === null || distance < best.distance - 1e-9;
          const tieWithEarlierTank =
            best !== null && Math.abs(distance - best.distance) <= 1e-9 && i < best.ownerIndex;
          if (closer || tieWithEarlierTank) {
            best = { pickup, ownerId: tank.id, ownerIndex: i, distance };
          }
        }
      }
      if (!best) break;
      results.push({ pickup: best.pickup, ownerId: best.ownerId });
      const pickedId = best.pickup.id;
      remaining = remaining.filter((p) => p.id !== pickedId);
    }

    if (results.length > 0) {
      this.pickups = remaining;
      if (this.pickups.length === 0) this.nextRollAt = time + STAR_RULES.nextPairDelay;
    }
    return results;
  }
}