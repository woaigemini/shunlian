/**
 * 平衡性测试场景：实际跑 1v1 / 2v2 / 3v3 对战
 *
 * 规则（按用户确认）：
 * - 每人 6 车车库（3 轻/装甲 + 2 中 + 1 重），一场战斗中一次只上一辆，阵亡后 4s 补下一辆；
 * - 1v1 = 每方 1 名玩家；2v2 = 每方 2 名玩家；3v3 = 每方 3 名玩家；
 * - 测试两类“战斗代码”：
 *   A. 不同坦克配置/构筑车库（garages.ts）
 *   B. 不同战斗战术脚本（tactics.ts）
 *   以及二者交叉。
 *
 * 主战场：64×48 对称竞技场（无基地，纯坦克车库淘汰战，胜负 = 一方 6 车全部耗尽）。
 * 基地战场：真实地图（平原 / 城市）+ 双方基地 + 3 座防御炮塔 + 城墙体（基地被毁或一方车库耗尽）。
 */

import { cloneMap, createEmptyMap, type MapState, type MapWall } from '../../src/mapModel';
import { WALL_BRICK, WALL_ROCK } from '../../src/mapTerrain';
import { buildMapByBiome } from '../../src/maps';
import { BaseBattle } from '../../src/base';
import { cloneGarageForPlayer, garageById } from './garages';
import { MapProbe, PathGrid, TeamSim, type PlayerLoadout, type TeamSimResult } from './multiSim';
import type { TacticId } from './tactics';

/* ───────────────────────── 战场准备 ───────────────────────── */

export function makeArena(): MapState {
  const W = 64;
  const H = 48;
  const map = createEmptyMap(W, H, 'plains');
  map.name = '平衡测试竞技场';
  map.id = 'balance-arena';
  const blocks: Array<{ x: number; y: number; w: number; h: number }> = [
    { x: 20, y: 9, w: 2, h: 9 },
    { x: 20, y: 30, w: 2, h: 9 },
    { x: 42, y: 9, w: 2, h: 9 },
    { x: 42, y: 30, w: 2, h: 9 },
  ];
  const walls: MapWall[] = [
    { id: 'arena-center', wallId: WALL_ROCK, shape: 'circle', x: W / 2, y: H / 2, radius: 2.4 },
    ...blocks.map((b, i) => ({
      id: `arena-b${i}`,
      wallId: WALL_BRICK,
      shape: 'rect' as const,
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
      cornerRadius: 0.3,
    })),
  ];
  map.walls = walls;
  map.player = { x: 9, y: H / 2 };
  map.enemy = { x: W - 9, y: H / 2 };
  return map;
}

export function arenaSpawns(count: number): { player: Array<{ x: number; y: number }>; enemy: Array<{ x: number; y: number }> } {
  const ys = count === 1 ? [24] : count === 2 ? [15, 33] : [10, 24, 38];
  return {
    player: ys.map((y) => ({ x: 9, y })),
    enemy: ys.map((y) => ({ x: 55, y })),
  };
}

interface BaseField {
  raw: MapState;
  grids: { player: PathGrid; enemy: PathGrid };
}

const baseFieldCache = new Map<string, BaseField>();

function getBaseField(biome: 'plains' | 'city'): BaseField {
  const cached = baseFieldCache.get(biome);
  if (cached) return cached;
  const raw = buildMapByBiome(biome);
  const probeBase = new BaseBattle({ map: cloneMap(raw), active: true });
  const probe = new MapProbe(probeBase.map);
  const grids = {
    player: new PathGrid(probeBase.map, 'player', 0.85, probe),
    enemy: new PathGrid(probeBase.map, 'enemy', 0.85, probe),
  };
  const field: BaseField = { raw, grids };
  baseFieldCache.set(biome, field);
  return field;
}

/* ───────────────────────── 单场对战 ───────────────────────── */

export type MapKind = 'arena' | 'plains' | 'city';

export interface MatchSpec {
  suite: string;
  mapKind: MapKind;
  /** 1 = 1v1，2 = 2v2，3 = 3v3（每方玩家数） */
  mode: 1 | 2 | 3;
  garageA: string;
  garageB: string;
  tacticA: TacticId;
  tacticB: TacticId;
  seed: number;
  /** true 时 A 方作为 enemy 侧（消除地图左右/出生顺序偏差） */
  swap: boolean;
  maxTime: number;
}

export interface MatchRecord {
  suite: string;
  mapKind: MapKind;
  mode: 1 | 2 | 3;
  garageA: string;
  garageB: string;
  tacticA: TacticId;
  tacticB: TacticId;
  seed: number;
  swap: boolean;
  winner: 'a' | 'b' | 'draw';
  reason: TeamSimResult['reason'];
  time: number;
  killsA: number;
  killsB: number;
  lostA: number;
  lostB: number;
  aliveA: number;
  aliveB: number;
  dmgA: number;
  dmgB: number;
  baseDmgA: number;
  baseDmgB: number;
  baseHpA: number;
  baseHpB: number;
  turretKillsA: number;
  turretKillsB: number;
  firstKillTime: number;
}

const garagePlayersCache = new Map<string, { player: PlayerLoadout[]; enemy: PlayerLoadout[] }>();

function garagePlayers(garageId: string, tactic: TacticId, count: number): { player: PlayerLoadout[]; enemy: PlayerLoadout[] } {
  const key = `${garageId}:${tactic}:${count}`;
  const cached = garagePlayersCache.get(key);
  if (cached) return cached;
  const g = garageById(garageId);
  const make = (side: 'player' | 'enemy'): PlayerLoadout[] =>
    Array.from({ length: count }, (_, i) => ({
      name: `${g.name}#${i + 1}`,
      garage: cloneGarageForPlayer(g, side, i),
      tactic,
    }));
  const val = { player: make('player'), enemy: make('enemy') };
  garagePlayersCache.set(key, val);
  return val;
}

export function runMatch(spec: MatchSpec): MatchRecord {
  const baseEnabled = spec.mapKind !== 'arena';
  const pA = garagePlayers(spec.garageA, spec.tacticA, spec.mode);
  const pB = garagePlayers(spec.garageB, spec.tacticB, spec.mode);
  const players = spec.swap ? { player: pB.player, enemy: pA.enemy } : { player: pA.player, enemy: pB.enemy };

  let map: MapState;
  let pathGrids: { player: PathGrid; enemy: PathGrid } | undefined;
  if (baseEnabled) {
    const field = getBaseField(spec.mapKind as 'plains' | 'city');
    map = cloneMap(field.raw);
    pathGrids = field.grids;
  } else {
    map = makeArena();
  }

  const sim = new TeamSim({
    map,
    players,
    baseEnabled,
    ...(baseEnabled ? {} : { spawns: arenaSpawns(spec.mode) }),
    ...(pathGrids ? { pathGrids } : {}),
    seed: spec.seed,
    maxTime: spec.maxTime,
  });
  const r = sim.run();
  // 结果按“A 视角 / B 视角”归一化（与 swap 无关）
  const aSide = spec.swap ? 'enemy' : 'player';
  const bSide = spec.swap ? 'player' : 'enemy';
  const winner: 'a' | 'b' | 'draw' = r.winner === 'draw' ? 'draw' : r.winner === aSide ? 'a' : 'b';
  return {
    suite: spec.suite,
    mapKind: spec.mapKind,
    mode: spec.mode,
    garageA: spec.garageA,
    garageB: spec.garageB,
    tacticA: spec.tacticA,
    tacticB: spec.tacticB,
    seed: spec.seed,
    swap: spec.swap,
    winner,
    reason: r.reason,
    time: r.time,
    killsA: r.kills[aSide],
    killsB: r.kills[bSide],
    lostA: r.tanksLost[aSide],
    lostB: r.tanksLost[bSide],
    aliveA: r.tanksAlive[aSide],
    aliveB: r.tanksAlive[bSide],
    dmgA: r.damage[aSide],
    dmgB: r.damage[bSide],
    baseDmgA: r.baseDamage[aSide],
    baseDmgB: r.baseDamage[bSide],
    baseHpA: r.baseHp[aSide],
    baseHpB: r.baseHp[bSide],
    turretKillsA: r.turretKills[aSide],
    turretKillsB: r.turretKills[bSide],
    firstKillTime: r.firstKillTime,
  };
}

/* ───────────────────────── 场景套件 ───────────────────────── */

export interface SuiteConfig {
  quick: boolean;
}

/** S1 镜像自检：同车库同战术对打，验证左右侧/随机种子无系统性偏差 */
export function runMirrorSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const seeds = quick ? [1, 2] : [1, 2, 3, 4];
  for (const mode of [1, 2, 3] as const) {
    for (const seed of seeds) {
      for (const swap of [false, true]) {
        out.push(
          runMatch({
            suite: 'mirror-arena',
            mapKind: 'arena',
            mode,
            garageA: 'garage-default',
            garageB: 'garage-default',
            tacticA: 'balanced',
            tacticB: 'balanced',
            seed,
            swap,
            maxTime: mode === 1 ? 300 : 240,
          }),
        );
      }
    }
  }
  for (const mode of [1, 3] as const) {
    for (const swap of [false, true]) {
      out.push(
        runMatch({
          suite: 'mirror-base',
          mapKind: 'plains',
          mode,
          garageA: 'garage-default',
          garageB: 'garage-default',
          tacticA: 'balanced',
          tacticB: 'balanced',
          seed: 1,
          swap,
          maxTime: 240,
        }),
      );
    }
  }
  return out;
}

/** 无序配对矩阵：每个无序对跑 2 场（同一种子，A 打 player 侧 / A 打 enemy 侧各一场，保证左右侧公平） */
function runMatrix(
  suite: string,
  mapKind: MapKind,
  entities: readonly string[],
  mode: 1 | 2 | 3,
  maxTime: number,
  makeSpec: (a: string, b: string, swap: boolean) => { garageA: string; garageB: string; tacticA: TacticId; tacticB: TacticId },
): MatchRecord[] {
  const out: MatchRecord[] = [];
  for (let i = 0; i < entities.length; i += 1) {
    for (let j = i; j < entities.length; j += 1) {
      const a = entities[i]!;
      const b = entities[j]!;
      for (const swap of [false, true]) {
        const s = makeSpec(a, b, swap);
        out.push(
          runMatch({
            suite,
            mapKind,
            mode,
            ...s,
            seed: 1,
            swap,
            maxTime,
          }),
        );
      }
    }
  }
  return out;
}

export const FAIR_GARAGES = ['garage-default', 'garage-long-range', 'garage-assault', 'garage-brawler', 'garage-mixed'] as const;
export const ARENA_TACTICS: readonly TacticId[] = ['balanced', 'hunter', 'focus-weak', 'flank', 'brawler'];
export const BASE_TACTICS: readonly TacticId[] = ['balanced', 'rush-base', 'defend', 'hunter'];

/** S2 车库对抗矩阵（竞技场，纯坦克淘汰） */
export function runGarageArenaSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const modes: Array<1 | 2 | 3> = quick ? [1, 3] : [1, 2, 3];
  for (const mode of modes) {
    out.push(
      ...runMatrix('garage-arena', 'arena', FAIR_GARAGES, mode, mode === 1 ? 300 : 240, (a, b) => ({
        garageA: a,
        garageB: b,
        tacticA: 'balanced',
        tacticB: 'balanced',
      })),
    );
  }
  return out;
}

/** S3 战术对抗矩阵（竞技场，默认出厂车库） */
export function runTacticArenaSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const modes: Array<1 | 2 | 3> = quick ? [1, 3] : [1, 2, 3];
  for (const mode of modes) {
    out.push(
      ...runMatrix('tactic-arena', 'arena', ARENA_TACTICS, mode, mode === 1 ? 300 : 240, (a, b) => ({
        garageA: 'garage-default',
        garageB: 'garage-default',
        tacticA: a as TacticId,
        tacticB: b as TacticId,
      })),
    );
  }
  return out;
}

/** S4 基地模式战术矩阵（平原，默认出厂车库） */
export function runTacticBaseSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const modes: Array<1 | 2 | 3> = quick ? [1, 3] : [1, 2, 3];
  for (const mode of modes) {
    out.push(
      ...runMatrix('tactic-base', 'plains', BASE_TACTICS, mode, 300, (a, b) => ({
        garageA: 'garage-default',
        garageB: 'garage-default',
        tacticA: a as TacticId,
        tacticB: b as TacticId,
      })),
    );
  }
  return out;
}

/** S5 基地模式车库子集（平原，均衡战术；另加远程冲基地 vs 默认守家） */
export function runGarageBaseSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const garages = ['garage-default', 'garage-long-range', 'garage-assault'] as const;
  const modes: Array<1 | 2 | 3> = quick ? [1, 3] : [1, 2, 3];
  for (const mode of modes) {
    out.push(
      ...runMatrix('garage-base', 'plains', garages, mode, 300, (a, b) => ({
        garageA: a,
        garageB: b,
        tacticA: 'balanced',
        tacticB: 'balanced',
      })),
    );
  }
  // 基地攻防专项：远程车库冲基地 vs 默认车库（守家 / 均衡推进）
  for (const mode of [1, 3] as const) {
    for (const defenderTactic of ['defend', 'balanced'] as const) {
      for (const swap of [false, true]) {
        out.push(
          runMatch({
            suite: `base-rush-${defenderTactic}`,
            mapKind: 'plains',
            mode,
            garageA: 'garage-long-range',
            garageB: 'garage-default',
            tacticA: 'rush-base',
            tacticB: defenderTactic,
            seed: 1,
            swap,
            maxTime: 300,
          }),
        );
      }
    }
  }
  return out;
}

/** S6 出场顺序（重坦先发 vs 出厂默认） */
export function runOrderSuite(): MatchRecord[] {
  const out: MatchRecord[] = [];
  for (const mode of [1, 2, 3] as const) {
    for (const swap of [false, true]) {
      out.push(
        runMatch({
          suite: 'order-arena',
          mapKind: 'arena',
          mode,
          garageA: 'garage-heavy-first',
          garageB: 'garage-default',
          tacticA: 'balanced',
          tacticB: 'balanced',
          seed: 1,
          swap,
          maxTime: mode === 1 ? 300 : 240,
        }),
      );
    }
  }
  for (const mode of [1, 3] as const) {
    for (const swap of [false, true]) {
      out.push(
        runMatch({
          suite: 'order-base',
          mapKind: 'plains',
          mode,
          garageA: 'garage-heavy-first',
          garageB: 'garage-default',
          tacticA: 'balanced',
          tacticB: 'balanced',
          seed: 1,
          swap,
          maxTime: 240,
        }),
      );
    }
  }
  return out;
}

/** S7 漏洞车库（自由滑条/违规）vs 各合法车库 */
export function runExploitSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const opponents = ['garage-default', 'garage-long-range', 'garage-assault', 'garage-mixed'] as const;
  const modes: Array<1 | 2 | 3> = quick ? [1, 3] : [1, 2, 3];
  for (const mode of modes) {
    for (const opp of opponents) {
      for (const swap of [false, true]) {
        out.push(
          runMatch({
            suite: 'exploit-arena',
            mapKind: 'arena',
            mode,
            garageA: 'garage-exploit',
            garageB: opp,
            tacticA: 'balanced',
            tacticB: 'balanced',
            seed: 1,
            swap,
            maxTime: mode === 1 ? 300 : 240,
          }),
        );
      }
    }
  }
  // 基地模式漏洞车库（冲基地）1v1 / 3v3 vs 默认车库均衡
  for (const mode of [1, 3] as const) {
    for (const swap of [false, true]) {
      out.push(
        runMatch({
          suite: 'exploit-base',
          mapKind: 'plains',
          mode,
          garageA: 'garage-exploit',
          garageB: 'garage-default',
          tacticA: 'rush-base',
          tacticB: 'balanced',
          seed: 1,
          swap,
          maxTime: 240,
        }),
      );
    }
  }
  return out;
}

/** S8 地图对比（城市 vs 平原，基地模式，远程车库 vs 默认） */
export function runMapSuite(quick: boolean): MatchRecord[] {
  const out: MatchRecord[] = [];
  const modes: Array<1 | 3> = quick ? [3] : [1, 3];
  for (const mapKind of ['plains', 'city'] as const) {
    for (const mode of modes) {
      for (const swap of [false, true]) {
        out.push(
          runMatch({
            suite: `map-${mapKind}`,
            mapKind,
            mode,
            garageA: 'garage-long-range',
            garageB: 'garage-default',
            tacticA: 'balanced',
            tacticB: 'balanced',
            seed: 1,
            swap,
            maxTime: 300,
          }),
        );
      }
    }
  }
  return out;
}

/* ───────────────────────── 汇总统计 ───────────────────────── */

export interface AggregateRow {
  key: string;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  /** 胜=1 平=0.5 负=0 → 得分率 0~1 */
  score: number;
  avgKills: number;
  avgLost: number;
  avgDmg: number;
  avgTime: number;
  avgBaseDmg: number;
  baseDestroyed: number;
}

export function aggregateByEntity(records: readonly MatchRecord[], side: 'A' | 'B'): AggregateRow[] {
  const map = new Map<string, { matches: number; wins: number; losses: number; draws: number; kills: number; lost: number; dmg: number; time: number; baseDmg: number; baseDestroyed: number }>();
  for (const r of records) {
    const key = side === 'A' ? (r.suite.includes('tactic') ? r.tacticA : r.garageA) : (r.suite.includes('tactic') ? r.tacticB : r.garageB);
    let e = map.get(key);
    if (!e) {
      e = { matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, lost: 0, dmg: 0, time: 0, baseDmg: 0, baseDestroyed: 0 };
      map.set(key, e);
    }
    e.matches += 1;
    if (r.winner === 'draw') e.draws += 1;
    else if ((r.winner === 'a') === (side === 'A')) e.wins += 1;
    else e.losses += 1;
    e.kills += side === 'A' ? r.killsA : r.killsB;
    e.lost += side === 'A' ? r.lostA : r.lostB;
    e.dmg += side === 'A' ? r.dmgA : r.dmgB;
    e.time += r.time;
    e.baseDmg += side === 'A' ? r.baseDmgA : r.baseDmgB;
    if ((side === 'A' ? r.baseHpB : r.baseHpA) <= 0 && r.mapKind !== 'arena') e.baseDestroyed += 1;
  }
  return [...map.entries()]
    .map(([key, e]) => ({
      key,
      matches: e.matches,
      wins: e.wins,
      losses: e.losses,
      draws: e.draws,
      score: (e.wins + 0.5 * e.draws) / Math.max(1, e.matches),
      avgKills: e.kills / Math.max(1, e.matches),
      avgLost: e.lost / Math.max(1, e.matches),
      avgDmg: e.dmg / Math.max(1, e.matches),
      avgTime: e.time / Math.max(1, e.matches),
      avgBaseDmg: e.baseDmg / Math.max(1, e.matches),
      baseDestroyed: e.baseDestroyed,
    }))
    .sort((a, b) => b.score - a.score || b.avgKills - a.avgKills);
}

export interface MatrixCell {
  wins: number;
  losses: number;
  draws: number;
  matches: number;
  score: number;
}

/** 配对矩阵：返回 row(实体A) × col(实体B) 的得分率（A 视角） */
export function buildPairMatrix(
  records: readonly MatchRecord[],
  entities: readonly string[],
  kind: 'garage' | 'tactic',
): Record<string, Record<string, MatrixCell>> {
  const out: Record<string, Record<string, MatrixCell>> = {};
  for (const a of entities) {
    out[a] = {};
    for (const b of entities) {
      out[a]![b] = { wins: 0, losses: 0, draws: 0, matches: 0, score: 0 };
    }
  }
  for (const r of records) {
    const a = kind === 'garage' ? r.garageA : r.tacticA;
    const b = kind === 'garage' ? r.garageB : r.tacticB;
    if (!out[a]?.[b]) continue;
    const cell = out[a]![b]!;
    cell.matches += 1;
    if (r.winner === 'draw') cell.draws += 1;
    else if (r.winner === 'a') cell.wins += 1;
    else cell.losses += 1;
  }
  for (const a of entities) {
    for (const b of entities) {
      const c = out[a]![b]!;
      c.score = (c.wins + 0.5 * c.draws) / Math.max(1, c.matches);
    }
  }
  return out;
}

export interface SuiteSummary {
  records: MatchRecord[];
  byMode: Record<string, MatchRecord[]>;
  reasonCounts: Record<string, number>;
  avgTime: number;
  baseDestroyed: number;
  timeout: number;
}

export function summarize(records: readonly MatchRecord[]): SuiteSummary {
  const byMode: Record<string, MatchRecord[]> = {};
  const reasonCounts: Record<string, number> = {};
  let timeSum = 0;
  let baseDestroyed = 0;
  let timeout = 0;
  for (const r of records) {
    const mk = `${r.mode}v${r.mode}`;
    (byMode[mk] ??= []).push(r);
    reasonCounts[r.reason] = (reasonCounts[r.reason] ?? 0) + 1;
    timeSum += r.time;
    if (r.reason === 'base') baseDestroyed += 1;
    if (r.reason === 'timeout') timeout += 1;
  }
  return {
    records: [...records],
    byMode,
    reasonCounts,
    avgTime: records.length > 0 ? timeSum / records.length : 0,
    baseDestroyed,
    timeout,
  };
}

/** 运行完整场景套件（可按 quick 减少模式/种子） */
export function runAllSuites(quick: boolean): Record<string, MatchRecord[]> {
  const all: MatchRecord[] = [
    ...runMirrorSuite(quick),
    ...runGarageArenaSuite(quick),
    ...runTacticArenaSuite(quick),
    ...runTacticBaseSuite(quick),
    ...runGarageBaseSuite(quick),
    ...runOrderSuite(),
    ...runExploitSuite(quick),
    ...runMapSuite(quick),
  ];
  const grouped: Record<string, MatchRecord[]> = {};
  for (const r of all) (grouped[r.suite] ??= []).push(r);
  return grouped;
}
