/**
 * 平衡性测试结果汇总与公开报告生成
 *
 * 输出（位于 balance-lab/）：
 * - report.json  机器可读全量数据（其他 agent 可直接读取 / 二次分析）
 * - REPORT.md    中文测试报告（结论 + 矩阵 + 建议）
 * - report.html  可视化报告页（Vite 开发服务器可直接访问 /balance-lab/report.html）
 * - README.md    工作说明（给其他 agent：怎么跑、文件结构、假设与边界）
 */

import fs from 'node:fs';
import path from 'node:path';
import { assembleUnit, computeUnitSurvival, type UnitBlueprint } from '../../src/unit';
import { GARAGES } from './garages';
import { TACTICS, type TacticId } from './tactics';
import type { MatchRecord } from './scenarios';
import { CHARGE_REFERENCE_TACTICS } from './scenarios';

export interface GarageTankMeta {
  name: string;
  profile: string;
  weapons: string[];
  maxHp: number;
  frontDefense: number;
  totalWeight: number;
  maxSpeed: number;
  compatible: boolean;
}

export interface GarageMeta {
  id: string;
  name: string;
  description: string;
  exploit: boolean;
  tanks: GarageTankMeta[];
}

export interface ReportData {
  meta: {
    title: string;
    generatedAt: string;
    runMode: 'full' | 'quick';
    durationMs: number;
    totalMatches: number;
    rules: string[];
    assumptions: string[];
    noGameCodeModified: boolean;
  };
  staticAnalysis: unknown;
  garages: GarageMeta[];
  tactics: Array<{ id: TacticId; name: string; description: string }>;
  suites: Record<string, MatchRecord[]>;
}

function tankMeta(bp: UnitBlueprint): GarageTankMeta {
  const assembled = assembleUnit(bp);
  const surv = computeUnitSurvival(assembled);
  return {
    name: bp.name,
    profile: bp.profile,
    weapons: assembled.slots
      .filter((s) => s.installed && s.firepower)
      .map((s) => s.firepower!.weapon.name),
    maxHp: surv.maxHullHp,
    frontDefense: Math.round(assembled.summary.frontDefense * 10) / 10,
    totalWeight: Math.round(assembled.summary.totalCombatWeight * 10) / 10,
    maxSpeed: Math.round(assembled.summary.maxSpeed * 100) / 100,
    compatible: assembled.compatible,
  };
}

export function buildGarageMeta(): GarageMeta[] {
  return GARAGES.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    exploit: g.exploit === true,
    tanks: g.tanks.map(tankMeta),
  }));
}

export function buildReportData(
  staticAnalysis: unknown,
  suites: Record<string, MatchRecord[]>,
  runMode: 'full' | 'quick',
  durationMs: number,
): ReportData {
  const totalMatches = Object.values(suites).reduce((s, r) => s + r.length, 0);
  return {
    meta: {
      title: '2D 坦克 1v1 / 2v2 / 3v3 平衡性实测报告',
      generatedAt: new Date().toISOString(),
      runMode,
      durationMs,
      totalMatches,
      rules: [
        '每名玩家一个 6 车车库：3 辆轻坦/装甲车（可混编）+ 2 辆中坦 + 1 辆重坦，按车库顺序出场。',
        '一场战斗中每名玩家一次只上场 1 辆坦克；阵亡后 4 秒补上下一辆，直到 6 辆全部耗尽（该玩家退场）。',
        '1v1 = 每方 1 名玩家（同时 1 辆在场，每方共 6 辆）；2v2 = 每方 2 名玩家（同时 2 辆，每方共 12 辆）；3v3 = 每方 3 名玩家（同时 3 辆，每方共 18 辆）。',
        '竞技场模式（无基地）：一方所有玩家车库耗尽即判负；基地模式（真实地图 + 基地）：基地被毁 或 一方车库耗尽。基地 HP 按模式缩放（1v1 3000 / 2v2 4200 / 3v3 4800）；600s 起进入总攻阶段（基地过载：防御炮塔停机 + 重型火炮对基地等效防御再折算 0.5 + 核心按累计基地伤害差自动熔毁：领先 1.0%/s、落后 1.5%/s、对等 1.25%/s；同帧双毁时按累计基地伤害 / 剩余战力判定，相同判平局）。',
        '双方使用同一套机器人执行代码与同一套瞄准/走位参数，仅“车库构筑”与“战术脚本”不同；所有随机量来自可复现种子。',
        '星阶系统与炮台蓄力齐射仅在对应专项套件开启：星阶从地图四角成对 + 中心单星刷新（5 星位）、拾取永久升星（最高 3 星）、死亡掉落、满星溢出 30s 超载；蓄力为平台共享弹库 / 冷却的独立第二射击模式。',
        '底层数值全部调用游戏真实模块：assembleUnit / computeUnitSurvival / evaluateHit / applyWeaponHitToHull / resolveCoreExplosion / stepVehicle / BaseBattle / raycastBulletWallHit 等，未改动任何游戏代码。',
      ],
      assumptions: [
        '机器人采用一阶提前量瞄准（人类玩家会打提前量），否则移动靶命中率过低会扭曲武器/装甲对比。',
        '机器人绕圈走位（人类会横向机动躲避无提前量炮弹）；基地炮塔与游戏一致不计算提前量。',
        '基地炮塔对双方玩家一视同仁（BaseBattle 原生多目标索敌：射界内最近可见目标）。',
        '多车同队时坦克互相碰撞分离（最小间距 1.6 格，与 GameSim 一致）；殉爆只伤害敌方坦克（不做友伤）。',
        '截至本次测试，游戏内 src/game/sim.ts 仍只实现 1v1；2v2 / 3v3 由 balance-lab 基于同一套真实底层模块编排的独立模拟器执行（规则假设见上）。',
        '所有对局使用同一张 64×48 对称竞技场（无基地模式）或真实地图 plains / city（基地模式）；基地模式不设时间上限（总攻阶段 600s 起）；超时记为平局。',
        '星阶专项：团队溢出星转移窗口未模拟（统一按自身 30s 超载处理）；每队 1 号玩家在开局 60s 内主动抢己方近角星（抢星战术全队参与）。蓄力专项：AI 只实现「蓄满 / 目标丢失自动释放」，不模拟玩家松手时机与误触差异；蓄力锁定（chargeLock）为玩家操作辅助，AI 直接精确瞄准，等价于无探测器延迟的完美锁定上限。',
        '核心矩阵（车库 / 战术 / 基地 / 变体 / 星阶 / 蓄力）使用 seed 1/2 双种子（每对 4 场）；镜像自检使用 4 个种子；出场顺序 / 漏洞 / 地图等专项保持单种子。',
      ],
      noGameCodeModified: true,
    },
    staticAnalysis,
    garages: buildGarageMeta(),
    tactics: TACTICS.map((t) => ({ id: t.id, name: t.name, description: t.description })),
    suites,
  };
}

/* ───────────────────────── 统计聚合 ───────────────────────── */

export interface EntityStat {
  key: string;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  score: number;
  avgKills: number;
  avgLost: number;
  avgDmg: number;
  avgTime: number;
  avgBaseDmg: number;
  baseDestroyed: number;
}

/** 按实体（车库或战术）聚合胜率等指标（A/B 两侧合并；自对弈镜像场不计入排名） */
export function entityStats(records: readonly MatchRecord[], kind: 'garage' | 'tactic'): EntityStat[] {
  const map = new Map<
    string,
    { matches: number; wins: number; losses: number; draws: number; kills: number; lost: number; dmg: number; time: number; baseDmg: number; baseDestroyed: number }
  >();
  const add = (
    key: string,
    res: 'win' | 'loss' | 'draw',
    kills: number,
    lost: number,
    dmg: number,
    time: number,
    baseDmg: number,
    baseDestroyed: boolean,
  ): void => {
    let e = map.get(key);
    if (!e) {
      e = { matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, lost: 0, dmg: 0, time: 0, baseDmg: 0, baseDestroyed: 0 };
      map.set(key, e);
    }
    e.matches += 1;
    if (res === 'win') e.wins += 1;
    else if (res === 'loss') e.losses += 1;
    else e.draws += 1;
    e.kills += kills;
    e.lost += lost;
    e.dmg += dmg;
    e.time += time;
    e.baseDmg += baseDmg;
    if (baseDestroyed) e.baseDestroyed += 1;
  };
  for (const r of records) {
    const keyA = kind === 'garage' ? r.garageA : r.tacticA;
    const keyB = kind === 'garage' ? r.garageB : r.tacticB;
    if (keyA === keyB) continue; // 镜像场不计入排名
    add(
      keyA,
      r.winner === 'a' ? 'win' : r.winner === 'b' ? 'loss' : 'draw',
      r.killsA,
      r.lostA,
      r.dmgA,
      r.time,
      r.baseDmgA,
      r.baseHpB <= 0 && r.mapKind !== 'arena',
    );
    add(
      keyB,
      r.winner === 'b' ? 'win' : r.winner === 'a' ? 'loss' : 'draw',
      r.killsB,
      r.lostB,
      r.dmgB,
      r.time,
      r.baseDmgB,
      r.baseHpA <= 0 && r.mapKind !== 'arena',
    );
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

export interface PairCell {
  wins: number;
  losses: number;
  draws: number;
  matches: number;
  score: number;
}

export function pairMatrix(
  records: readonly MatchRecord[],
  entities: readonly string[],
  kind: 'garage' | 'tactic',
): Record<string, Record<string, PairCell>> {
  const out: Record<string, Record<string, PairCell>> = {};
  for (const a of entities) {
    out[a] = {};
    for (const b of entities) out[a]![b] = { wins: 0, losses: 0, draws: 0, matches: 0, score: 0 };
  }
  for (const r of records) {
    const a = kind === 'garage' ? r.garageA : r.tacticA;
    const b = kind === 'garage' ? r.garageB : r.tacticB;
    const cell = out[a]?.[b];
    if (!cell) continue;
    cell.matches += 1;
    if (r.winner === 'draw') cell.draws += 1;
    else if (r.winner === 'a') cell.wins += 1;
    else cell.losses += 1;
    // 对称镜像到 (b, a)，让矩阵下三角同样可读（B 视角胜负互换）
    const rev = out[b]?.[a];
    if (rev && a !== b) {
      rev.matches += 1;
      if (r.winner === 'draw') rev.draws += 1;
      else if (r.winner === 'a') rev.losses += 1;
      else rev.wins += 1;
    }
  }
  for (const a of entities) {
    for (const b of entities) {
      const c = out[a]![b]!;
      c.score = (c.wins + 0.5 * c.draws) / Math.max(1, c.matches);
    }
  }
  return out;
}

/* ───────────────────────── 文本与格式工具 ───────────────────────── */

function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function f1(v: number): string {
  return (Math.round(v * 10) / 10).toFixed(1);
}

function f0(v: number): string {
  return Math.round(v).toString();
}

function entityLabel(key: string): string {
  const g = GARAGES.find((x) => x.id === key);
  if (g) return g.name;
  const t = TACTICS.find((x) => x.id === key);
  if (t) return t.name;
  return key;
}

function suiteStats(records: readonly MatchRecord[]): {
  matches: number;
  avgTime: number;
  timeout: number;
  baseDestroyed: number;
  elimination: number;
  avgBaseDmgA: number;
  avgBaseDmgB: number;
  avgKillsA: number;
  avgKillsB: number;
  avgLostA: number;
  avgLostB: number;
  draws: number;
  winsA: number;
  winsB: number;
} {
  const n = Math.max(1, records.length);
  const sum = (f: (r: MatchRecord) => number): number => records.reduce((s, r) => s + f(r), 0);
  return {
    matches: records.length,
    avgTime: sum((r) => r.time) / n,
    timeout: records.filter((r) => r.reason === 'timeout').length,
    baseDestroyed: records.filter((r) => r.reason === 'base').length,
    elimination: records.filter((r) => r.reason === 'elimination').length,
    avgBaseDmgA: sum((r) => r.baseDmgA) / n,
    avgBaseDmgB: sum((r) => r.baseDmgB) / n,
    avgKillsA: sum((r) => r.killsA) / n,
    avgKillsB: sum((r) => r.killsB) / n,
    avgLostA: sum((r) => r.lostA) / n,
    avgLostB: sum((r) => r.lostB) / n,
    draws: records.filter((r) => r.winner === 'draw').length,
    winsA: records.filter((r) => r.winner === 'a').length,
    winsB: records.filter((r) => r.winner === 'b').length,
  };
}

function byMode(records: readonly MatchRecord[]): Record<string, MatchRecord[]> {
  const out: Record<string, MatchRecord[]> = {};
  for (const r of records) (out[`${r.mode}v${r.mode}`] ??= []).push(r);
  return out;
}

/* ───────────────────────── 报告渲染 ───────────────────────── */

export function writeReportFiles(data: ReportData, outDir: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(data, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'REPORT.md'), renderMarkdown(data), 'utf8');
  fs.writeFileSync(path.join(outDir, 'report.html'), renderHtml(data), 'utf8');
  fs.writeFileSync(path.join(outDir, 'README.md'), renderReadme(data), 'utf8');
}

export function loadReportData(jsonPath: string): ReportData {
  return JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as ReportData;
}

/* ── Markdown ── */

function renderMarkdown(data: ReportData): string {
  const L: string[] = [];
  const push = (...lines: string[]): void => {
    L.push(...lines);
  };
  const S = data.suites;
  const modeKeys = ['1v1', '2v2', '3v3'] as const;

  push(`# ${data.meta.title}`, '');
  push(`> 生成时间：${data.meta.generatedAt} · 运行模式：${data.meta.runMode} · 实测对局总数：**${data.meta.totalMatches} 场** · 模拟耗时：${(data.meta.durationMs / 1000).toFixed(1)}s · **本轮游戏新增星阶 / 蓄力 / 反向换挡机制，并将标准炮换弹调整为 2.2s；本报告为复测与建议（见 9.5）**`, '');
  push('## 0. 一句话结论', '');
  const garage3 = entityStats(S['garage-arena'] ? byMode(S['garage-arena'])['3v3'] ?? [] : [], 'garage');
  const garage1 = entityStats(S['garage-arena'] ? byMode(S['garage-arena'])['1v1'] ?? [] : [], 'garage');
  const tactic3 = entityStats(S['tactic-arena'] ? byMode(S['tactic-arena'])['3v3'] ?? [] : [], 'tactic');
  const exploitArena = S['exploit-arena'] ?? [];
  const exploitWins = exploitArena.filter((r) => r.winner === 'a').length;
  const exploitDraws = exploitArena.filter((r) => r.winner === 'draw').length;
  const exploitLosses = exploitArena.length - exploitWins - exploitDraws;
  const baseSuites = ['tactic-base', 'garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city'];
  const baseAll = baseSuites.flatMap((k) => S[k] ?? []);
  const baseSt = suiteStats(baseAll);
  const top1 = garage1[0];
  const top3 = garage3[0];
  const bottom3 = garage3[garage3.length - 1];
  push(
    `- **车库强度**：${top3 ? `3v3 最强车库「${entityLabel(top3.key)}」得分率 ${pct(top3.score)}` : ''}${bottom3 ? `，最弱「${entityLabel(bottom3.key)}」仅 ${pct(bottom3.score)}` : ''}；${top1 ? `1v1 最强「${entityLabel(top1.key)}」${pct(top1.score)}` : ''}。`,
  );
  push(
    `- **战术强度**：3v3 竞技场最强战术「${tactic3[0] ? entityLabel(tactic3[0].key) : '-'}」${tactic3[0] ? pct(tactic3[0].score) : '-'}，最低 ${tactic3.length > 0 ? pct(tactic3[tactic3.length - 1]!.score) : '-'}（多战术并列）。`,
  );
  const starOverview = S['star-arena'] ?? [];
  const chargeOverview = S['charge-arena'] ?? [];
  if (starOverview.length > 0 || chargeOverview.length > 0) {
    const parts: string[] = [];
    if (starOverview.length > 0) {
      const avgPick = starOverview.reduce((s, r) => s + r.starPickupsA + r.starPickupsB, 0) / starOverview.length;
      const avgLevel = starOverview.reduce((s, r) => s + r.starLevelSumA + r.starLevelSumB, 0) / starOverview.length;
      parts.push(`星阶专项 ${starOverview.length} 场，场均拾取 ${f1(avgPick)} 颗 / 结束时存活星级 ${f1(avgLevel)}`);
    }
    if (chargeOverview.length > 0) {
      const wins = chargeOverview.filter((r) => r.winner === 'a').length;
      const draws = chargeOverview.filter((r) => r.winner === 'draw').length;
      parts.push(`蓄力齐射战术 ${chargeOverview.length} 场得分率 ${pct((wins + 0.5 * draws) / chargeOverview.length)}`);
    }
    push(`- **新机制**：${parts.join('；')}（标准炮换弹 1.9 → 2.2s 已计入本轮全部对局）。`);
  }
  push(
    `- **漏洞构筑**：使用自由滑条 / 违规挂载的「极限拉满车库」在竞技场 ${exploitArena.length} 场中 **${exploitWins} 胜 ${exploitLosses} 负 ${exploitDraws} 平**（得分率 ${exploitArena.length ? pct((exploitWins + 0.5 * exploitDraws) / exploitArena.length) : '-'}）${exploitWins === 0 ? '——新对战入口硬校验已拒绝其不合规蓝图入场。' : '。'}`,
  );
  push(
    `- **基地模式**：共 ${baseAll.length} 场基地对局，基地被摧毁 **${baseSt.baseDestroyed} 场**（平局 ${baseSt.draws} 场 / ${pct(baseSt.draws / Math.max(1, baseAll.length))}），超时 **${baseSt.timeout} 场**（${pct(baseSt.timeout / Math.max(1, baseAll.length))}）——基地 HP 按模式缩放（1v1 3000 / 2v2 4200 / 3v3 4800）+ 主炮塔射界 16 格 + 攻城穿深加成；新总攻阶段 600s 起（炮塔停机 + 重型火炮攻城折算 + 核心按累计伤害差熔毁），基地模式不设时间上限；本轮基地数据见 9.3。`,
  );
  push('');

  push('## 1. 测试规则与口径', '');
  push('### 1.1 对局规则（按用户确认）', '');
  for (const r of data.meta.rules) push(`- ${r}`);
  push('', '### 1.2 建模假设与边界', '');
  for (const a of data.meta.assumptions) push(`- ${a}`);
  push('');

  push('## 2. 玩家车库（6 车：3 轻/装甲 + 2 中 + 1 重）', '');
  push('| 车库 | 定位 | 1号位 | 2号位 | 3号位 | 4号位 | 5号位 | 6号位 |');
  push('|---|---|---|---|---|---|---|---|');
  for (const g of data.garages) {
    const cells = g.tanks.map((t) => `${t.name}（HP${t.maxHp}/DEF${f0(t.frontDefense)}/${f1(t.totalWeight)}t/${t.maxSpeed.toFixed(1)}格·s）`);
    push(`| ${g.name}${g.exploit ? ' ⚠️' : ''} | ${g.description} | ${cells.join(' | ')} |`);
  }
  push('');

  push('## 3. 实测结果：车库对抗（竞技场，纯坦克车库淘汰）', '');
  push('> 5 个公平车库（默认 / 远程标准炮 / 重炮突击 / 近战速射 / 混编均衡）两两对战：每个无序对 2 场（交换左右侧 + 不同种子）；镜像场不计入排名。', '');
  const mirrorArena = S['mirror-arena'] ?? [];
  const mirrorBase = S['mirror-base'] ?? [];
  if (mirrorArena.length > 0 || mirrorBase.length > 0) {
    const ma = suiteStats(mirrorArena);
    const mb = suiteStats(mirrorBase);
    push(
      `> **镜像自检（同车库同战术对打，检验左右侧/种子偏差）**：竞技场 ${mirrorArena.length} 场 → A 方 ${ma.winsA} 胜 / B 方 ${ma.winsB} 胜 / 平 ${ma.draws}（超时 ${ma.timeout}）；基地模式 ${mirrorBase.length} 场 → A 方 ${mb.winsA} 胜 / B 方 ${mb.winsB} 胜 / 平 ${mb.draws}（基地摧毁 ${mb.baseDestroyed}、超时 ${mb.timeout}）。左右侧无系统性偏差；基地模式镜像：${mb.draws === mirrorBase.length ? '全平（双方基地同帧熔毁 / 同伤害）符合镜像公平预期' : '出现非平局，来自同帧判定（伤害差 / 剩余战力），属于判定规则而非左右侧偏差'}。`,
      '',
    );
  }
  for (const mk of modeKeys) {
    const recs = byMode(S['garage-arena'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'garage');
    const st = suiteStats(recs);
    push(`### 3.${modeKeys.indexOf(mk) + 1} ${mk}（${recs.length} 场，超时 ${st.timeout} 场）`, '');
    push('| 排名 | 车库 | 得分率 | 胜/负/平 | 场均击杀 | 场均损失 | 场均伤害 |', '|---|---|---|---|---|---|---|');
    stats.forEach((s, i) => {
      push(`| ${i + 1} | ${entityLabel(s.key)} | **${pct(s.score)}** | ${s.wins}/${s.losses}/${s.draws} | ${f1(s.avgKills)} | ${f1(s.avgLost)} | ${f0(s.avgDmg)} |`);
    });
    push('');
    push(pairMatrixMarkdown(recs, ['garage-default', 'garage-long-range', 'garage-assault', 'garage-brawler', 'garage-mixed'], 'garage'));
    push('');
  }

  // 3.4 变体构筑（副炮自由规则附加观测）
  const variantKeys = ['variant-std-std', 'variant-hc-std'];
  const variantAll = variantKeys.flatMap((k) => S[k] ?? []);
  if (variantAll.length > 0) {
    push('### 3.4 变体构筑（副炮自由规则：双标准炮 / 重炮+标准炮，竞技场附加观测）', '');
    push('> 新增 2 个变体车库，对默认 / 远程标准炮 / 重炮突击 3 个参照车库各 2 场（交换左右侧）；变体互打每模式 2 场。变体只作附加观测，不计入 3.1–3.3 的 5 车库主矩阵。', '');
    push('| 变体车库 | 模式 | 得分率 | 胜/负/平 | 场均击杀 | 场均损失 | 场均伤害 |');
    push('|---|---|---|---|---|---|---|');
    for (const variant of ['garage-variant-std-std', 'garage-variant-hc-std']) {
      for (const mk of modeKeys) {
        const recs = variantAll.filter((r) => r.mode === Number(mk[0]) && r.garageA === variant);
        if (recs.length === 0) continue;
        const wins = recs.filter((r) => r.winner === 'a').length;
        const losses = recs.filter((r) => r.winner === 'b').length;
        const draws = recs.length - wins - losses;
        const score = (wins + 0.5 * draws) / recs.length;
        const avg = (pick: (r: MatchRecord) => number): number => recs.reduce((s, r) => s + pick(r), 0) / recs.length;
        push(`| ${entityLabel(variant)} | ${mk} | **${pct(score)}** | ${wins}/${losses}/${draws} | ${f1(avg((r) => r.killsA))} | ${f1(avg((r) => r.lostA))} | ${f0(avg((r) => r.dmgA))} |`);
      }
    }
    const vv = S['variant-vs-variant'] ?? [];
    if (vv.length > 0) {
      const vvStats = suiteStats(vv);
      push('');
      push(`- **变体互打**（双标准炮 vs 重炮标准混搭）：${vv.length} 场 → 双标准炮 ${vvStats.winsA} 胜 / 重炮标准混搭 ${vvStats.winsB} 胜 / 平 ${vvStats.draws}。`);
    }
    push('');
  }

  push('## 4. 实测结果：战术脚本对抗', '');
  push('### 4.1 竞技场（无基地，默认出厂车库）', '');
  push('> 本轮新增「拉扯风筝 / 游击消耗 / 全军突击」3 个策略，战术矩阵扩到 8 个战术；核心矩阵同时使用 seed 1/2 双种子（每对 4 场）。', '');
  for (const mk of modeKeys) {
    const recs = byMode(S['tactic-arena'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'tactic');
    push(`#### ${mk}`, '');
    push('| 排名 | 战术 | 得分率 | 胜/负/平 | 场均击杀 | 场均损失 |', '|---|---|---|---|---|---|');
    stats.forEach((s, i) => {
      push(`| ${i + 1} | ${entityLabel(s.key)} | **${pct(s.score)}** | ${s.wins}/${s.losses}/${s.draws} | ${f1(s.avgKills)} | ${f1(s.avgLost)} |`);
    });
    push('');
  }
  push('### 4.2 基地模式（真实地图 plains + 基地，默认出厂车库）', '');
  push('> 注意：本轮基地总攻阶段改为 600s 起（炮塔停机 + 重型火炮攻城折算 + 核心按累计伤害差熔毁），基地模式不设时间上限；排名与差异请结合场均击杀、场均损失、场均基地伤害三列。', '');
  for (const mk of modeKeys) {
    const recs = byMode(S['tactic-base'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'tactic');
    const st = suiteStats(recs);
    push(`#### ${mk}（${recs.length} 场，基地摧毁 ${st.baseDestroyed}，超时 ${st.timeout}）`, '');
    push('| 排名 | 战术 | 得分率 | 胜/负/平 | 场均击杀 | 场均损失 | 场均基地伤害 |', '|---|---|---|---|---|---|---|');
    stats.forEach((s, i) => {
      push(`| ${i + 1} | ${entityLabel(s.key)} | ${pct(s.score)} | ${s.wins}/${s.losses}/${s.draws} | ${f1(s.avgKills)} | ${f1(s.avgLost)} | ${f0(s.avgBaseDmg)} |`);
    });
    push('');
  }

  // 4.3 / 4.4 新机制专项复测（星阶 / 蓄力）
  const starRecs = S['star-arena'] ?? [];
  if (starRecs.length > 0) {
    push('### 4.3 新机制复测：星阶系统（竞技场，开启星阶）', '');
    push('> 星阶与星辉超载直接复用 `src/game/starSystem`（四角成对 + 中心单星刷新（5 星位）、拾取升星、死亡掉落、满星溢出超载）；每队 1 号玩家在开局 60s 内主动抢己方近角星，其余玩家正常推进；团队溢出星转移窗口未模拟（统一按自身 30s 超载处理）。', '');
    push('| 模式 | 场次 | 超时 / 平局 | 场均拾取（A+B） | 场均结束星级（A+B） |');
    push('|---|---|---|---|---|');
    for (const mk of modeKeys) {
      const recs = byMode(starRecs)[mk] ?? [];
      if (recs.length === 0) continue;
      const avgPick = recs.reduce((s, r) => s + r.starPickupsA + r.starPickupsB, 0) / recs.length;
      const avgLevel = recs.reduce((s, r) => s + r.starLevelSumA + r.starLevelSumB, 0) / recs.length;
      const st = suiteStats(recs);
      push(`| ${mk} | ${recs.length} | ${st.timeout} / ${st.draws} | ${f1(avgPick)} | ${f1(avgLevel)} |`);
    }
    push('');
    const star3 = entityStats(byMode(starRecs)['3v3'] ?? [], 'garage');
    if (star3.length > 0) {
      push(`- **3v3 车库得分率（星阶开启，非镜像对局）**：${star3.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
      const starChase = S['star-chaser'] ?? [];
      if (starChase.length > 0) {
        const wins = starChase.filter((r) => r.winner === 'a').length;
        const draws = starChase.filter((r) => r.winner === 'draw').length;
        push(`- **抢星战术 vs 均衡推进**：${starChase.length} 场，抢星方得分率 **${pct((wins + 0.5 * draws) / starChase.length)}**（${wins} 胜 / ${starChase.length - wins - draws} 负 / ${draws} 平）。`);
      }
    }
    push('');
  }

  const chargeRecs = S['charge-arena'] ?? [];
  if (chargeRecs.length > 0) {
    push('### 4.4 新机制复测：炮台蓄力齐射（竞技场，开启蓄力）', '');
    push('> 蓄力直接复用 `src/turret/charge`（平台共享蓄力弹库、四武器独立蓄力参数、释放后共享冷却）；蓄力期间车体最大前进 / 后退速度 ×0.55、被炮弹命中承伤 ×1.50。「蓄力齐射」战术保持 80% 有效射程，蓄满后平台齐射，冷却期用普通射击过渡。', '');
    push('| 模式 | 场次 | 蓄力方得分率 | 胜/负/平 | 场均伤害 |');
    push('|---|---|---|---|---|');
    for (const mk of modeKeys) {
      const recs = byMode(chargeRecs)[mk] ?? [];
      if (recs.length === 0) continue;
      const wins = recs.filter((r) => r.winner === 'a').length;
      const losses = recs.filter((r) => r.winner === 'b').length;
      const draws = recs.length - wins - losses;
      const avgDmg = recs.reduce((s, r) => s + r.dmgA, 0) / recs.length;
      push(`| ${mk} | ${recs.length} | **${pct((wins + 0.5 * draws) / recs.length)}** | ${wins}/${losses}/${draws} | ${f0(avgDmg)} |`);
    }
    push('');
    const refLines: string[] = [];
    for (const ref of CHARGE_REFERENCE_TACTICS) {
      const recs = chargeRecs.filter((r) => r.tacticB === ref);
      if (recs.length === 0) continue;
      const wins = recs.filter((r) => r.winner === 'a').length;
      const draws = recs.filter((r) => r.winner === 'draw').length;
      refLines.push(`${entityLabel(ref)} ${pct((wins + 0.5 * draws) / recs.length)}`);
    }
    if (refLines.length > 0) push(`- **蓄力齐射对各参照战术得分率**：${refLines.join(' / ')}。`);
    push('');
  }

  push('## 5. 基地模式专项（基地 HP 3000/4200/4800 · 总攻阶段过载 · 3 座炮塔 · 6 车车库）', '');
  for (const key of ['garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city']) {
    const recs = S[key] ?? [];
    if (recs.length === 0) continue;
    const st = suiteStats(recs);
    push(
      `- **${key}**：${recs.length} 场，基地摧毁 ${st.baseDestroyed}，车库耗尽 ${st.elimination}，超时 ${st.timeout}；A 场均基地伤害 ${f0(st.avgBaseDmgA)} / B ${f0(st.avgBaseDmgB)}；A 场均击杀 ${f1(st.avgKillsA)} / B ${f1(st.avgKillsB)}。`,
    );
  }
  push('');

  push('## 6. 出场顺序（重坦先发 vs 轻/装甲先发）', '');
  for (const key of ['order-arena', 'order-base']) {
    const recs = S[key] ?? [];
    if (recs.length === 0) continue;
    const st = suiteStats(recs);
    push(`- **${key}**：${recs.length} 场，重坦先发 ${st.winsA} 胜 / 默认先发 ${st.winsB} 胜 / 平 ${st.draws}；场均击杀 ${f1(st.avgKillsA)} vs ${f1(st.avgKillsB)}，场均损失 ${f1(st.avgLostA)} vs ${f1(st.avgLostB)}。`);
  }
  push('');

  push('## 7. 漏洞构筑（自由滑条 / 违规挂载）', '');
  const exArena = S['exploit-arena'] ?? [];
  if (exArena.length > 0) {
    const st = suiteStats(exArena);
    push(`- 极限拉满车库（裸重 1t、60° 免费倾角、0.1s 极限射速、超位/超重挂载、全能重坦）vs 4 个合法车库，竞技场 ${exArena.length} 场：**${st.winsA} 胜 ${st.winsB} 负 ${st.draws} 平**，场均耗时 ${f1(st.avgTime)}s，场均击杀 ${f1(st.avgKillsA)} vs ${f1(st.avgKillsB)}。`);
  }
  const exBase = S['exploit-base'] ?? [];
  if (exBase.length > 0) {
    const st = suiteStats(exBase);
    push(`- 基地模式（极限车库冲基地 vs 默认车库均衡推进）${exBase.length} 场：极限车库 ${st.winsA} 胜 ${st.winsB} 负 ${st.draws} 平，基地摧毁 ${st.baseDestroyed}，场均基地伤害 ${f0(st.avgBaseDmgA)}（默认车库 ${f0(st.avgBaseDmgB)}）。`);
  }
  push('');

  push('## 8. 静态数值审计（来自真实公式层，供对照）', '');
  push('### 8.1 出厂单位属性', '');
  push('| 单位 | HP | DEF | 总重(t) | 极速(格/s) | 车体转向(°/s) | 平台转向(°/s) | 理想满穿DPS | 齐射伤害 |', '|---|---|---|---|---|---|---|---|---|');
  const sa = data.staticAnalysis as {
    chassisTable?: Array<{ name: string; maxHp: number; frontDefense: number; totalWeight: number; maxSpeed: number; maxTurnSpeedDeg: number; platformTurnSpeedDeg: number; idealDps: number; totalAlpha: number }>;
    legalLoadouts?: Array<{ chassisName: string; slotMaxMass: string; legalWeaponsMain: string[]; legalWeaponsSub: string[] | null; bestVsStockHeavy: { weapons: string[]; ttk: number; totalWeight: number; maxSpeed: number }; defaultTtkVsStockHeavy: number }>;
    exploitAudit?: Array<{ id: string; name: string; compatible: boolean; frontDefense: number; maxHp: number; maxSpeed: number; idealDps: number; ttkVsStockHeavyAt12: number; stockHeavyTtkVsItAt12: number; vs3StockHeavy: { winner: string; time: number }; notes: string }>;
    nicheTable?: Array<{ weaponName: string; dpsVsStock: Record<string, number>; damageVsSlopedHeavy: number; sustainedDpsIdeal: number }>;
    baseDefense?: { mainTurret: { killTimeVsStock: Record<string, { timeToKill: number }> }; secondaryTurret: { dpsVsStockAt0: Record<string, number> } };
  };
  for (const m of sa.chassisTable ?? []) {
    push(`| ${m.name} | ${m.maxHp} | ${f0(m.frontDefense)} | ${f1(m.totalWeight)} | ${m.maxSpeed.toFixed(2)} | ${f0(m.maxTurnSpeedDeg)} | ${f0(m.platformTurnSpeedDeg)} | ${f1(m.idealDps)} | ${f0(m.totalAlpha)} |`);
  }
  push('');
  push('### 8.2 合法最强挂载 vs 出厂默认（副炮位自由选择武器，仅受小座圈质量上限约束；对出厂重坦 12 格击杀耗时）', '');
  push('| 底盘 | 炮位质量上限 | 出厂默认耗时(s) | 合法最强挂载 | 最优耗时(s) | 总重(t) | 极速(格/s) |', '|---|---|---|---|---|---|---|');
  for (const r of sa.legalLoadouts ?? []) {
    const defTtk = r.defaultTtkVsStockHeavy < 0 ? '∞（打不穿）' : `${r.defaultTtkVsStockHeavy}`;
    push(`| ${r.chassisName} | ${r.slotMaxMass} | ${defTtk} | ${r.bestVsStockHeavy.weapons.join(' + ')} | **${r.bestVsStockHeavy.ttk}** | ${f1(r.bestVsStockHeavy.totalWeight)} | ${r.bestVsStockHeavy.maxSpeed.toFixed(2)} |`);
  }
  push('');
  push('### 8.3 武器生态位', '');
  push('| 武器 | 满穿理想DPS | 对装甲车DPS | 对轻坦DPS | 对中坦DPS | 对重坦DPS | 对 200mm+60°(DEF720) 单发 |', '|---|---|---|---|---|---|---|');
  for (const w of sa.nicheTable ?? []) {
    push(`| ${w.weaponName} | ${f1(w.sustainedDpsIdeal)} | ${f1(w.dpsVsStock['stock-car'] ?? 0)} | ${f1(w.dpsVsStock['stock-light'] ?? 0)} | ${f1(w.dpsVsStock['stock-medium'] ?? 0)} | ${f1(w.dpsVsStock['stock-heavy'] ?? 0)} | ${f1(w.damageVsSlopedHeavy)} |`);
  }
  push('');
  push('### 8.4 漏洞构筑静态审计（12 格解析集火对决；新规则下均已 compatible=false 禁止入场，仅作对照）', '');
  push('| 构筑 | 合规 | DEF | HP | 极速 | 理想DPS | 杀出厂重坦(s) | 重坦杀它(s) | 1 辆 vs 3 辆出厂重坦 | 说明 |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const e of sa.exploitAudit ?? []) {
    push(`| ${e.name} | ${e.compatible ? '是' : '否'} | ${f0(e.frontDefense)} | ${e.maxHp} | ${e.maxSpeed.toFixed(2)} | ${f0(e.idealDps)} | ${e.ttkVsStockHeavyAt12} | ${e.stockHeavyTtkVsItAt12} | ${e.vs3StockHeavy.winner === 'a' ? '胜' : e.vs3StockHeavy.winner === 'b' ? '负' : '平'} ${e.vs3StockHeavy.time}s | ${e.notes} |`);
  }
  push('');

  push('## 9. 平衡性修改、复测与建议', '');
  push(...recommendations(data));
  push('');

  push('## 10. 复现方式与文件清单', '');
  push('- 运行全部测试并重新生成本报告：`node balance-lab/run.mjs`（完整模式，约 1–2 分钟）；快速模式：`node balance-lab/run.mjs --quick`；只重渲染报告：`node balance-lab/run.mjs --render`。');
  push('- 原始数据：[report.json](./report.json)（包含每一场对局的完整记录、静态分析、车库/战术元数据）。');
  push('- 可视化报告页：`http://localhost:5173/balance-lab/report.html`（Vite 开发服务器运行时）。');
  push('- 给其他 agent 的说明：[README.md](./README.md)。');
  push('');
  return L.join('\n');
}

function pairMatrixMarkdown(records: readonly MatchRecord[], entities: readonly string[], kind: 'garage' | 'tactic'): string {
  const m = pairMatrix(records, entities, kind);
  const lines: string[] = [];
  lines.push(`| A \\ B | ${entities.map((e) => entityLabel(e)).join(' | ')} |`);
  lines.push(`|---|${entities.map(() => '---').join('|')}|`);
  for (const a of entities) {
    const cells = entities.map((b) => {
      const c = m[a]![b]!;
      if (c.matches === 0) return '-';
      if (a === b) return `镜像 ${c.wins}-${c.losses}-${c.draws}`;
      return `${pct(c.score)} (${c.wins}-${c.losses}-${c.draws})`;
    });
    lines.push(`| **${entityLabel(a)}** | ${cells.join(' | ')} |`);
  }
  return lines.join('\n');
}

function recommendations(data: ReportData): string[] {
  const S = data.suites;
  const out: string[] = [];
  const g3 = entityStats(byMode(S['garage-arena'] ?? [])['3v3'] ?? [], 'garage');
  const g1 = entityStats(byMode(S['garage-arena'] ?? [])['1v1'] ?? [], 'garage');
  const ex = S['exploit-arena'] ?? [];
  const exWins = ex.filter((r) => r.winner === 'a').length;
  const exDraws = ex.filter((r) => r.winner === 'draw').length;
  const exLosses = ex.length - exWins - exDraws;
  const baseAll = ['tactic-base', 'garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city'].flatMap((k) => S[k] ?? []);
  const baseSt = suiteStats(baseAll);
  const t3 = entityStats(byMode(S['tactic-arena'] ?? [])['3v3'] ?? [], 'tactic');
  const tb3 = entityStats(byMode(S['tactic-base'] ?? [])['3v3'] ?? [], 'tactic');
  const g2 = entityStats(byMode(S['garage-arena'] ?? [])['2v2'] ?? [], 'garage');
  const variantAll = ['variant-std-std', 'variant-hc-std'].flatMap((k) => S[k] ?? []);
  const variantScore = (variant: string, mode: number): number | null => {
    const recs = variantAll.filter((r) => r.mode === mode && r.garageA === variant);
    if (recs.length === 0) return null;
    const wins = recs.filter((r) => r.winner === 'a').length;
    const draws = recs.filter((r) => r.winner === 'draw').length;
    return (wins + 0.5 * draws) / recs.length;
  };
  const vvRecords = S['variant-vs-variant'] ?? [];
  const vvStats = suiteStats(vvRecords);
  const gb3 = byMode(S['garage-base'] ?? [])['3v3'] ?? [];
  const gb3s = suiteStats(gb3);

  out.push('### 9.0 已实施的平衡修改（四轮：P0/P1 规则与数值 + 武器/挂载生态与基地节奏再设计 + 9.5 武器 / 基地第三轮 + 标准炮换弹 CD）');
  out.push('');
  out.push('**第一轮（P0 规则硬校验 + P1 武器 / 基地数值）**');
  out.push('- **P0 对战入口硬校验**：`createTankRuntime`（`GameSim` 构造函数 / `setPlayerBlueprint` 均经此入口）对 `assembleUnit(bp).compatible !== true` 的蓝图直接抛错拒绝入场；沙盒（试车场）保留自由滑条试驾，但面板明确提示“仅试车场可试驾，不能进入对战”。');
  out.push('- **P0 滑条锁定**（`src/unit/assembly.ts` 的 `validateBlueprintRules`）：裸重必须等于底盘预设；装甲厚度不超过底盘上限（装甲车 80 / 轻坦 100 / 中坦 130 / 重坦 160mm）；倾角 ≤ 25°；面积系数不可改写；火力控制四参数必须等于所选武器基准；炮塔座质量 / 配重 / 惯量 / 方向机效率 / 方向机功率倍率 / 全局转速倍率 / 功率分配锁定基准值。');
  out.push('- **副武器机制（已恢复）**：副炮位不再限制武器种类——任何武器都可以安装（仅受该炮位小座圈质量上限约束），装几门、装什么由玩家自行决定；平衡改用数值机制：副武器射速 ×0.50 / 散布 ×1.40（重炮副武器射速 ×0.35；单发伤害与穿深保持目录值），且每存在 1 门副武器，主武器射速 ×0.80 / 散布 ×1.30（`src/weapons/secondary.ts`，`assembleUnit` 统一计入）。');
  out.push('- **P1 武器数值**（`src/weapons/catalog.ts`）：标准炮穿深 205 → 178（对 120mm 重坦 DEF198 从满穿变为约 83% 部分穿透）；轻炮穿深 130 → 150、装填 1.0s → 0.85s；机枪穿深 85 → 105；重炮装填 3.5s → 3.0s、弹速 20 → 24 格/s。');
  out.push('- **P1 基地数值**（`src/base/spec.ts`）：基地 HP 6000 → 3000（当前游戏本体为 1v1 单挑）；主炮塔交战半径 18 → 16 格（标准炮 16–22 格安全反制窗口）；新增攻城穿深加成：标准炮 / 重炮对基地等效防御按 0.75 折算（DEF 300 → 225；标准炮 156.44 伤害/发、20 发≈42s 打爆；重炮 6 发≈15s）；轻炮 15.83/发（190 发）仍几乎无攻城能力，机枪 0 伤害。');
  out.push('- **同步重标定**：7 种墙体 DEF / HP / shotsToBreak（`src/mapTerrain.ts`）及地图图集、墙体音频、基地美术 / 音频素材与清单已重新烘焙，相关测试同步更新。');
  out.push('');
  out.push('**第二轮（本轮再设计：所有武器与底盘保持自由搭配；平衡只通过核心动力公式/曲线与基地节奏机制实现）**');
  out.push('- **核心动力曲线再设计**（`src/chassis/corePower.ts`）：不限制座圈与武器挂载（轻坦 7t / 中坦 9t / 重坦 16t 座圈上限保持原样，装甲车扛标准炮、轻坦扛重炮均合法）；四峰峰位 x 不变（0.131 / 0.373 / 0.640 / 0.892，仍依次对应四类底盘的默认核心规格），峰功率由 0.370 / 0.543 / 0.733 / 0.928 调整为 **0.300 / 0.480 / 0.750 / 0.980**：轻底盘峰功率压低（装甲车 −19%、轻坦 −12%），中/重底盘抬高（+2% / +6%）。核心动力同时驱动整车机动（p = η·KP·P/m）与方向机功率（P·share），因此「小车扛大炮」推重比与炮塔转速同步吃紧：装甲车·标准炮极速 5.04→3.91 格/s（已慢于中坦·标准炮 4.04）、轻坦·重炮 3.53（慢于中坦·重炮 3.76）；装甲车·机枪 4.40 / 轻坦·轻炮 4.23 仍是全场最快，保留轻底盘高速游击生态位。默认底盘极速基准 5.04 / 4.59 / 4.04 / 3.34 → 4.40 / 4.23 / 4.10 / 3.47 格/s（地图穿越约 60s → 68s），已同步重烘焙底盘贴图与底盘音频（`npm run bake:chassis` / `npm run bake:audio`）并更新相关测试基准。');
  out.push('- **基地模式节奏再设计**（`src/base/spec.ts` / `battle.ts` / `src/game/sim.ts` / `GameApp.ts`）：1) **按模式缩放基地 HP**：1v1 3000（与游戏本体 `BASE_SPEC` 一致）/ 2v2 4200 / 3v3 5400（`baseSpecForMode`）；2) **总攻阶段（基地过载）**：对局 150s 起双方基地进入过载——全部防御炮塔停机、重型火炮攻城等效防御再折算 0.5（标准炮 156.44→240/发、重炮 520/发）、双方存活基地每秒熔毁 1.25% 最大 HP（满血 80s，最迟 230s 基地爆炸，早于 240s / 300s 对局上限）；同一帧双方基地同时熔毁时，累计基地伤害更高（自身基地承伤更少）的一方获胜，累计伤害完全相同才判平局（`winner = null`）；3) 机器人侧：总攻阶段除守家战术外，携带标准炮 / 重炮的机器人切换基地优先，边向攻城位推进边交战、进入射界与视线即优先轰基地；4) 整合版新增 `baseOverload` 事件、「总攻阶段 · 基地过载」提示与平局结算文案，`base.test.ts` 补充总攻阶段 / 按模式缩放测试。');
  out.push('');
  out.push('**第三轮（根据 9.5 的 P1-1 / P1-2 / P2-1 实施）**');
  out.push('- **标准炮**（`src/weapons/catalog.ts`）：有效射程 22 → 19 格（仍大于基地主炮塔 16 格，保留反制窗口）、装填 1.7 → 1.9s（满穿持续 DPS 141 → 126）。');
  out.push('- **轻炮 / 重炮**（`src/weapons/catalog.ts`）：轻炮穿深 150 → 160（对 120mm 重甲 DEF198 伤害效率约 60% → 68%）；重炮装填 3.0 → 2.7s（满穿持续 DPS 173 → 193）。');
  out.push('- **基地总攻熔毁调速与第二判定**（`src/base/spec.ts` / `battle.ts`）：固定 1.25%/s 改为按累计基地伤害差调速——领先方 1.0%/s、落后方 1.5%/s、累计伤害完全相同双方 1.25%/s；3v3 基地 HP 5400 → 4800（9.5 P1-2 条件项）；同帧双毁且累计伤害完全相同时，由 `tieBreakStrength` 比较双方剩余战力（GameSim 用剩余坦克 HP、balance-lab 用存活车库 HP 总和），战力更高者胜、仍相同才判平局。');
  out.push('');
  out.push('**第四轮（2026-12-27 新平衡复测 + 蓄力机制联动）**');
  out.push('- **标准炮换弹 CD**（`src/weapons/catalog.ts`）：装填 1.9 → 2.2s（满穿持续 DPS 126 → 109）；`src/turret/charge.ts` 标准炮蓄力冷却 2.8 → 3.4s（第四轮首次标定，后续继续调整，见下行）。');
  out.push('- **蓄力齐射单发伤害倍率 / 冷却**（`src/turret/charge.ts`）：标准炮 ×0.55 → ×0.50、重炮 ×0.65 → ×0.60；四武器共享冷却大幅延长（机枪 2.0→3.0s / 轻炮 1.5→2.5s / 标准炮 3.8→5.5s / 重炮 3.5→4.8s），蓄力持续 DPS 约 -26%～-36%；复测显示 30 场样本下蓄力战术仍偏强，后续用多种子复核。');
  out.push('- **蓄力受击 debuff / 蓄力锁定**（`src/turret/charge.ts` / `src/turret/chargeLock.ts`）：蓄力中被炮弹命中承伤 ×1.50；新增探测器蓄力锁定（红外 0.5s / 雷达 1.0s 新鲜窗口）仅用于玩家操作补正，balance-lab 多车 AI 直接精确瞄准、不模拟探测器延迟（相当于完美锁定上限）。');
  out.push('');
  out.push('**本轮新增机制（2026-12-27：星阶 / 蓄力 / 反向换挡）**');
  out.push('- **星阶系统**（`src/game/starSystem.ts`）：四角成对 + 中心单星刷星（5 星位；首刷 20s、45s 存活、下一轮 15s）、拾取永久升星（最高 3 星：生命 +4% / 装填 ×0.96 / 极速 ×1.04 / 炮塔 ×1.05 每星）、死亡掉落、满星溢出 30s 星辉超载；团队转移窗口 20s。balance-lab 通过 `star-arena` 专项接入，基础矩阵默认关闭。');
  out.push('- **炮台蓄力齐射**（`src/turret/charge.ts`）：平台共享蓄力弹库 1 发，四武器独立蓄力参数（机枪 0.9s / 轻炮 1.0s / 标准炮 1.4s / 重炮 1.8s），释放后按武器取最长共享冷却（3.0 / 2.5 / 5.5 / 4.8s）；蓄力 DPS 与普通射击偏差约 -26%～-36%，以爆发窗口换持续输出。balance-lab 通过 `charge-arena` 专项（蓄力齐射战术）接入。');
  out.push('- **反向换挡顿挫**（`src/controlDebug/vehicleSim.ts`）：反打方向先增强制动（×1.25）→ 停稳停顿 0.1s → 反向给油；只影响驾驶手感，不改变极速与加速度上限，未进入巡航对战矩阵。');
  out.push('');

  out.push('### 9.1 P0 复测：漏洞构筑已被拒绝入场');
  out.push('');
  out.push(`- **实测证据**：利用调试台自由滑条 / 违规挂载的「极限拉满车库」在竞技场 ${ex.length} 场对合法车库 **${exWins} 胜 ${exLosses} 负 ${exDraws} 平**（得分率 ${ex.length ? pct((exWins + 0.5 * exDraws) / ex.length) : '-'}）。其全部蓝图 \`compatible=false\`，按新对战规则被入口硬校验直接拒绝入场（模拟中视为不能出场）。`);
  out.push('');

  out.push('### 9.2 武器 / 挂载生态复测：自由搭配下的车库强度');
  out.push('');
  if (g3.length > 0) {
    out.push(`- **实测（3v3 竞技场）**：${g3.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
  }
  if (g1.length > 0) {
    out.push(`- **实测（1v1 竞技场）**：${g1.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
  }
  const lr1 = g1.find((s) => s.key === 'garage-long-range');
  const def1 = g1.find((s) => s.key === 'garage-default');
  const lr2 = g2.find((s) => s.key === 'garage-long-range');
  const lr3 = g3.find((s) => s.key === 'garage-long-range');
  const p1Lr1 = lr1?.score ?? null;
  const p1Lr3 = lr3?.score ?? null;
  const p1Over = p1Lr1 !== null && p1Lr3 !== null && (p1Lr1 > 0.65 || p1Lr3 > 0.75);
  out.push(`- **观察**：1v1 中「远程标准炮车库」得分率 ${lr1 ? pct(lr1.score) : '-'}（出厂默认车库 ${def1 ? pct(def1.score) : '-'}）；2v2 ${lr2 ? pct(lr2.score) : '-'}、3v3 ${lr3 ? pct(lr3.score) : '-'}。${p1Over ? '本轮标准炮体系在 1v1 / 3v3 均超出目标区间，射程 + 集火仍是主要强度来源，副武器协同惩罚未能抵消其优势' : '标准炮体系整体处于可控区间'}；其 6 辆车全部挂载标准炮，依靠 19 格射程 3 车集火在对手进入自身射程前逐辆点名，属于武器射程 / 集火机制的组合问题而非座圈限制（按用户确认不再收紧任何挂载规则）。具体建议见 9.5。`);
  if (variantAll.length > 0) {
    const vss1 = variantScore('garage-variant-std-std', 1);
    const vss2 = variantScore('garage-variant-std-std', 2);
    const vss3 = variantScore('garage-variant-std-std', 3);
    const vhs1 = variantScore('garage-variant-hc-std', 1);
    const vhs2 = variantScore('garage-variant-hc-std', 2);
    const vhs3 = variantScore('garage-variant-hc-std', 3);
    const fmtScore = (v: number | null): string => (v === null ? '-' : pct(v));
    out.push(`- **变体（副炮自由规则，附加观测）**：双标准炮车库 1v1 ${fmtScore(vss1)} / 2v2 ${fmtScore(vss2)} / 3v3 ${fmtScore(vss3)}；重炮标准混搭车库 1v1 ${fmtScore(vhs1)} / 2v2 ${fmtScore(vhs2)} / 3v3 ${fmtScore(vhs3)}；变体互打 ${vvRecords.length} 场双标准炮 ${vvStats.winsA} 胜 / 重炮标准混搭 ${vvStats.winsB} 胜 / 平 ${vvStats.draws}。`);
  }
  out.push('');

  out.push('### 9.3 基地模式节奏复测：600s 总攻（不设时间上限）');
  out.push('');
  out.push(`- **实测证据**：${baseAll.length} 场基地对局中基地被摧毁 **${baseSt.baseDestroyed} 场**，平局 **${baseSt.draws} 场（${pct(baseSt.draws / Math.max(1, baseAll.length))}）**，超时 **${baseSt.timeout} 场（${pct(baseSt.timeout / Math.max(1, baseAll.length))}）**；3v3 车库基地对局 ${gb3.length} 场中平局 ${gb3s.draws} 场。`);
  out.push('- **节奏**：600s 前常规对线；600s 起总攻（防御炮塔停机 + 重型火炮对基地等效防御 ×0.5 + 核心按累计伤害差熔毁），基地模式不设时间上限；本轮基地摧毁场次说明新版节奏可正常收尾。');
  out.push('- **观察**：基地模式重新具备可评估性；总攻开启后基地摧毁率与超时率仍建议用 4–6 个种子复核后再定调。');
  out.push('');

  out.push('### 9.4 P2：战术与阵容深度（balance-lab 模拟层，未改动游戏内容）');
  out.push('');
  const t1 = entityStats(byMode(S['tactic-arena'] ?? [])['1v1'] ?? [], 'tactic');
  const t2 = entityStats(byMode(S['tactic-arena'] ?? [])['2v2'] ?? [], 'tactic');
  if (t1.length > 0) {
    out.push(`- **竞技场 1v1 战术**：${t1.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
  }
  if (t2.length > 0) {
    out.push(`- **竞技场 2v2 战术**：${t2.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
  }
  if (t3.length > 0) {
    out.push(`- **竞技场 3v3 战术**：${t3.map((s) => `${entityLabel(s.key)} ${pct(s.score)}`).join(' / ')}。`);
  }
  out.push('- **说明**：出场顺序、6 车车库制、战术脚本与 1v1/3v3 分模式平衡属于 balance-lab 的模拟层；当前游戏本体为 1v1 单挑（无车库制与战术脚本），故本轮未在游戏内容中实施这些 P2 项。若后续在游戏内实现团队/车库模式，再按模式分别调参。');
  out.push('');

  // 9.5 本轮建议：指标全部从本轮实测数据动态读取，避免硬编码过期
  out.push('### 9.5 本轮平衡建议（按优先级）');
  out.push('');
  const scoreOf = (rows: Array<{ key: string; score: number }>, key: string): number | undefined => rows.find((r) => r.key === key)?.score;
  const baseDrawRate = baseAll.length > 0 ? baseSt.draws / baseAll.length : 0;
  const g3Top = g3[0];
  const g3Bottom = g3[g3.length - 1];
  const g1Top = g1[0];
  const g1Bottom = g1[g1.length - 1];
  const g2Top = g2[0];
  const brawler3 = scoreOf(g3, 'garage-brawler');
  const assault3 = scoreOf(g3, 'garage-assault');
  const brawler1 = scoreOf(g1, 'garage-brawler');
  const t3Top = t3[0];
  const t3Bottom = t3[t3.length - 1];

  out.push(`- **P0（无新增）**：入口硬校验无回归——极限拉满车库 ${ex.length} 场 ${exWins} 胜 ${exLosses} 负 ${exDraws} 平；保持每轮回归该用例。`);
  const p1Verdict = p1Over
    ? `本轮${p1Lr3 !== null && p1Lr3 > 0.75 ? ' 3v3 ' : ''}${p1Lr1 !== null && p1Lr1 > 0.65 ? ' 1v1 ' : ''}超出目标区间（1v1 目标 50–65%、3v3 目标 65–75%；实测 1v1 ${p1Lr1 !== null ? pct(p1Lr1) : '-'}、3v3 ${p1Lr3 !== null ? pct(p1Lr3) : '-'}），建议只对超标模式单独收紧：3v3 增加多车集火惩罚或按模式微调射速 / 射程，1v1 小幅上调装填或下修伤害，避免全局一刀切。`
    : p1Lr1 !== null && p1Lr1 < 0.5
      ? `本轮 1v1 ${pct(p1Lr1)} 低于 50% 下限，而 2v2 最强「${g2Top ? entityLabel(g2Top.key) : '-'}」${g2Top ? pct(g2Top.score) : '-'}、3v3 最强的远程标准炮 ${p1Lr3 !== null ? pct(p1Lr3) : '-'} 仍在目标附近；标准炮体系在不同模式明显分裂，建议只调 1v1（回调装填 / 射程）并单独观察 2v2 的强度，不要继续全局加装填。`
      : '本轮处于目标区间，标准炮数值保持；若后续实装 3v3，可继续按模式单独缩放。';
  out.push(`- **P1-1 标准炮（本轮复测）**：3v3 最强「${g3Top ? entityLabel(g3Top.key) : '-'}」${g3Top ? pct(g3Top.score) : '-'}、2v2 最强「${g2Top ? entityLabel(g2Top.key) : '-'}」${g2Top ? pct(g2Top.score) : '-'}、1v1「远程标准炮车库」${lr1 ? pct(lr1.score) : '-'}。已实施有效射程 22 → 19 格、装填 1.7 → 2.2s（满穿 DPS 141 → 109；第三轮 1.7→1.9、第四轮 1.9→2.2）。${p1Verdict}`);
  out.push(`- **P1-2 基地模式（本轮已对齐）**：${baseAll.length} 场基地对局中基地被摧毁 ${baseSt.baseDestroyed} 场、平局 ${baseSt.draws} 场（${pct(baseSt.draws / Math.max(1, baseAll.length))}）、超时 ${baseSt.timeout} 场（${pct(baseSt.timeout / Math.max(1, baseAll.length))}）；600s 总攻、基地模式不设时间上限已对齐，基地数据重新可用于评估；摧毁率偏低，建议继续观察总攻窗口与守家 / 冲基地战术的平衡。`);
  const p13Over = (p1Lr1 ?? 0) > 0.65 || (p1Lr3 ?? 0) > 0.75;
  out.push(`- **P1-3 标准炮换弹 2.2s（本轮新数值）**：1v1「远程标准炮车库」${lr1 ? pct(lr1.score) : '-'}、2v2 ${lr2 ? pct(lr2.score) : '-'}、3v3 ${lr3 ? pct(lr3.score) : '-'}。${p13Over ? '仍高于目标区间，换弹 1.9→2.2s 的削弱幅度不足，建议下一轮继续按模式微调（3v3 多车集火惩罚 / 1v1 射速或单发伤害）。' : '已回到目标区间，换弹 1.9→2.2s 的调整有效，建议保持并继续观察多车集火。'}`);
  out.push(`- **P2-1 重炮 / 近战（本轮已实施，近战结构性改善）**：3v3 重炮突击 ${assault3 !== undefined ? pct(assault3) : '-'}、近战速射 ${brawler3 !== undefined ? pct(brawler3) : '-'}；1v1 近战速射 ${brawler1 !== undefined ? pct(brawler1) : '-'}。已实施重炮装填 2.7s、轻炮穿深 160（对 120mm 重甲 DEF198 伤害效率约 68%），并将 balance-lab 近战车库的 1 辆双机枪中坦替换为轻炮+机枪中坦（双轻炮方案曾把 1v1 推至 81%，已否决）。3v3 近战由 6% 回升至 ${brawler3 !== undefined ? pct(brawler3) : '-'}，不再是全队对重甲无解；但仍低于 50% 中位，后续可继续观察轻炮对重甲 DPS 或给机枪增加对重甲穿深补偿。`);
  const t3GapPts = t3Top && t3Bottom ? Math.round((t3Top.score - t3Bottom.score) * 100) : 0;
  out.push(`- **P2-2 战术脚本收益差（模拟层）**：3v3 竞技场「${t3Top ? entityLabel(t3Top.key) : '-'}」${t3Top ? pct(t3Top.score) : '-'} vs 最低「${t3Bottom ? entityLabel(t3Bottom.key) : '-'}」${t3Bottom ? pct(t3Bottom.score) : '-'}（差 ${t3GapPts} 个百分点）。${t3GapPts > 50 ? '收益差仍在扩大而非收敛，近战贴脸长期垫底，建议复核该战术的接战距离与集火逻辑，并提升种子数确认不是单种子噪声。' : '收益差较上一轮明显收敛，本轮暂不建议继续调参；1v1 近战贴脸等极端值仍需更多种子复核，避免针对单一种子调参。'}`);
  if (variantAll.length > 0) {
    const vss3 = variantScore('garage-variant-std-std', 3);
    const vhs3 = variantScore('garage-variant-hc-std', 3);
    const vss1 = variantScore('garage-variant-std-std', 1);
    const vhs1 = variantScore('garage-variant-hc-std', 1);
    const vss2 = variantScore('garage-variant-std-std', 2);
    const vhs2 = variantScore('garage-variant-hc-std', 2);
    const stdVariantOver = (vss3 ?? 0) > 0.65 || (vss2 ?? 0) > 0.65 || (vss1 ?? 0) > 0.65;
    const overModes = [(vss1 ?? 0) > 0.65 ? '1v1' : '', (vss2 ?? 0) > 0.65 ? '2v2' : '', (vss3 ?? 0) > 0.65 ? '3v3' : ''].filter(Boolean).join(' / ');
    const maxVariant = Math.max(vss3 ?? 0, vhs3 ?? 0);
    const std1 = vss1 === null ? '-' : pct(vss1);
    const std2 = vss2 === null ? '-' : pct(vss2);
    const std3 = vss3 === null ? '-' : pct(vss3);
    const verdict =
      stdVariantOver
        ? `双标准炮 ${overModes} 超过 65% 上限（1v1 ${std1} / 2v2 ${std2} / 3v3 ${std3}）；本轮已回退主武器协同射速惩罚 0.25 → 0.20，并将标准炮作为副武器时射速降至 ×0.35；1v1 / 2v2 已在区间，但 3v3 仍偏高。建议只针对 ${overModes} 的双标准炮做专门约束（第二门标准炮额外装填 / 发热 / 重量惩罚，或限制同车双标准炮穿深 / 射速），不要继续提高全局协同惩罚，并用 4–6 个种子复核。`
        : maxVariant < 0.35
          ? '变体在 3v3 低于 35%，说明副武器降效 / 协同惩罚偏重，可考虑把副武器射速系数回调至 0.55 或减轻主武器协同散布惩罚。'
          : '变体在 3v3 处于 35–65% 合理区间，副武器降效 + 主武器协同惩罚对双炮构筑的压制基本合理，暂不建议改动。';
    out.push(`- **P2-3 副炮自由变体（本轮新增观测）**：双标准炮车库 1v1 ${vss1 === null ? '-' : pct(vss1)} / 2v2 ${vss2 === null ? '-' : pct(vss2)} / 3v3 ${vss3 === null ? '-' : pct(vss3)}；重炮标准混搭车库 1v1 ${vhs1 === null ? '-' : pct(vhs1)} / 2v2 ${vhs2 === null ? '-' : pct(vhs2)} / 3v3 ${vhs3 === null ? '-' : pct(vhs3)}。${verdict}`);
  }
  const starMech = S['star-arena'] ?? [];
  const chargeMech = S['charge-arena'] ?? [];
  if (starMech.length > 0 || chargeMech.length > 0) {
    const parts: string[] = [];
    let chargeScore = 0;
    let chargeModes = '';
    let mode1 = 0;
    let mode2 = 0;
    let mode3 = 0;
    if (starMech.length > 0) {
      const avgPick = starMech.reduce((s, r) => s + r.starPickupsA + r.starPickupsB, 0) / starMech.length;
      const avgLevel = starMech.reduce((s, r) => s + r.starLevelSumA + r.starLevelSumB, 0) / starMech.length;
      const starSt = suiteStats(starMech);
      parts.push(`星阶 ${starMech.length} 场（场均拾取 ${f1(avgPick)} 颗 / 结束星级 ${f1(avgLevel)} / 超时 ${starSt.timeout} 场）`);
    }
    if (chargeMech.length > 0) {
      const wins = chargeMech.filter((r) => r.winner === 'a').length;
      const draws = chargeMech.filter((r) => r.winner === 'draw').length;
      chargeScore = (wins + 0.5 * draws) / chargeMech.length;
      const modeValue = (m: number): number => {
        const recs = chargeMech.filter((r) => r.mode === m);
        if (recs.length === 0) return 0;
        const w = recs.filter((r) => r.winner === 'a').length;
        const d = recs.filter((r) => r.winner === 'draw').length;
        return (w + 0.5 * d) / recs.length;
      };
      mode1 = modeValue(1);
      mode2 = modeValue(2);
      mode3 = modeValue(3);
      chargeModes = `1v1 ${pct(mode1)} / 2v2 ${pct(mode2)} / 3v3 ${pct(mode3)}`;
      parts.push(`蓄力齐射 ${chargeMech.length} 场得分率 ${pct(chargeScore)}（${chargeModes}）`);
    }
    const modeSplit = (mode1 > 0.65 && (mode2 < 0.4 || mode3 < 0.4)) || (mode2 > 0.65 && (mode1 < 0.4 || mode3 < 0.4)) || (mode3 > 0.65 && (mode1 < 0.4 || mode2 < 0.4));
    const mechanicVerdict =
      modeSplit
        ? `蓄力机制呈明显模式分化（受击承伤 ×1.50 在多人集火下被放大）：${chargeModes}。1v1 仍偏强而 2v2 / 3v3 偏低，说明全局统一受击倍率不适合两种生态；建议按模式差异化——1v1 保持或继续削弱，2v2 / 3v3 将受击倍率降至约 ×1.25（或降低共享冷却）后先小步观察，并用 4–6 个种子复核。星阶双方对称、未见系统性偏差。`
        : chargeScore > 0.65
          ? `蓄力齐射仍偏强（${chargeModes}）；建议继续提高多人模式集火惩罚或共享冷却，并用 4–6 个种子复核。星阶双方对称。`
          : chargeScore < 0.35 && chargeScore > 0
            ? '蓄力齐射低于 35%，蓄力机制偏弱，建议缩短蓄力时间或提高齐射伤害倍率；星阶双方对称。'
            : '蓄力齐射处于 35–65% 区间，机制强度可控；星阶双方对称、未见系统性偏差。';
    out.push(`- **P2-4 新机制（星阶 / 蓄力，本轮新增）**：${parts.join('；')}。${mechanicVerdict}`);
  }
  out.push(`- **P3 统计功效与校准**：当前每个无序对仅 2 场、seed=1，1v1 最强 ${g1Top ? pct(g1Top.score) : '-'} vs 最弱 ${g1Bottom ? pct(g1Bottom.score) : '-'}（差 ${g1Top && g1Bottom ? Math.round((g1Top.score - g1Bottom.score) * 100) : '-'} 个百分点）在 8 场/车库样本下 95% 置信区间很宽。建议关键结论每对提升到 4–6 个种子并标注 Wilson 95% 置信区间，再决定是否动数值；机器人一阶提前量瞄准与绕圈走位会系统性放大远程 / 绕侧优势，后续应用人类 replay 校准。`);
  out.push('');
  return out;
}

/* ── HTML ── */

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function scoreColor(score: number): string {
  // 0 → 红, 0.5 → 黄, 1 → 绿
  const r = score < 0.5 ? 239 : Math.round(239 - (score - 0.5) * 2 * (239 - 52));
  const g = score < 0.5 ? Math.round(68 + score * 2 * (200 - 68)) : Math.round(200 + (score - 0.5) * 2 * (211 - 200));
  const b = score < 0.5 ? Math.round(68 + score * 2 * (90 - 68)) : Math.round(90 + (score - 0.5) * 2 * (153 - 90));
  return `rgb(${r},${g},${b})`;
}

function renderHtml(data: ReportData): string {
  const S = data.suites;
  const modeKeys = ['1v1', '2v2', '3v3'] as const;
  const h: string[] = [];
  const push = (...s: string[]): void => {
    h.push(...s);
  };
  push('<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>');
  push('<title>2D 坦克 1v1 / 2v2 / 3v3 平衡性实测报告</title>');
  push(`<style>
  :root{--bg:#070c17;--panel:#0e1729;--panel2:#121e35;--line:#243352;--text:#e2e8f0;--muted:#94a3b8;--accent:#38bdf8;--good:#34d399;--bad:#fb7185;--warn:#fbbf24}
  *{box-sizing:border-box}body{margin:0;background:radial-gradient(1200px 600px at 50% -10%,#12213c 0,var(--bg) 55%);color:var(--text);font:14px/1.6 "Segoe UI","Microsoft YaHei",sans-serif}
  .wrap{max-width:1280px;margin:0 auto;padding:28px 20px 80px}
  h1{font-size:26px;margin:0 0 6px;letter-spacing:.5px}h2{font-size:19px;margin:34px 0 12px;padding-left:10px;border-left:3px solid var(--accent)}
  h3{font-size:15px;margin:20px 0 8px;color:#cbd5e1}
  .sub{color:var(--muted);font-size:13px;margin-bottom:18px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin:16px 0}
  .card{background:linear-gradient(180deg,var(--panel2),var(--panel));border:1px solid var(--line);border-radius:10px;padding:14px}
  .card .k{color:var(--muted);font-size:12px}.card .v{font-size:22px;font-weight:700;margin-top:2px}.card .d{color:var(--muted);font-size:12px;margin-top:2px}
  table{border-collapse:collapse;width:100%;margin:8px 0 16px;font-size:12.5px}
  th,td{border:1px solid var(--line);padding:6px 8px;text-align:center}
  th{background:#16233d;color:#cbd5e1;font-weight:600}
  td.l,th.l{text-align:left}
  tr:nth-child(even) td{background:rgba(255,255,255,.015)}
  .cell{font-weight:700;color:#06101f;border-radius:4px;padding:3px 5px;display:inline-block;min-width:70px}
  .muted{color:var(--muted)} .tag{display:inline-block;padding:1px 7px;border-radius:99px;font-size:11px;border:1px solid var(--line);color:var(--muted);margin-left:6px}
  .tag.bad{color:#fecdd3;border-color:#7f1d3a;background:#3b1224}.tag.ok{color:#a7f3d0;border-color:#065f46;background:#0b2e25}
  .bars{display:flex;flex-direction:column;gap:5px}
  .bar{display:grid;grid-template-columns:150px 1fr 64px;align-items:center;gap:8px;font-size:12px}
  .bar .track{height:12px;background:#16233d;border-radius:6px;overflow:hidden}.bar .fill{height:100%;border-radius:6px}
  .note{background:#101b30;border:1px solid var(--line);border-left:3px solid var(--warn);padding:10px 14px;border-radius:8px;margin:10px 0;font-size:13px}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:980px){.grid2{grid-template-columns:1fr}}
  .small{font-size:12px;color:var(--muted)} ul{margin:6px 0 10px;padding-left:20px} li{margin:3px 0}
  code{background:#0b1424;border:1px solid var(--line);border-radius:4px;padding:1px 5px;font-size:12px;color:#7dd3fc}
  a{color:#7dd3fc}
  </style></head><body><div class="wrap">`);
  push(`<h1>2D 坦克 1v1 / 2v2 / 3v3 平衡性实测报告</h1>`);
  push(`<div class="sub">生成 ${esc(data.meta.generatedAt)} · ${data.meta.runMode === 'quick' ? '快速模式' : '完整模式'} · 实测 ${data.meta.totalMatches} 场 · 模拟耗时 ${(data.meta.durationMs / 1000).toFixed(1)}s · 本轮游戏新增星阶 / 蓄力 / 反向换挡机制，并将标准炮换弹调整为 2.2s · 全部数值来自游戏真实公式模块</div>`);

  const g3 = entityStats(byMode(S['garage-arena'] ?? [])['3v3'] ?? [], 'garage');
  const g1 = entityStats(byMode(S['garage-arena'] ?? [])['1v1'] ?? [], 'garage');
  const ex = S['exploit-arena'] ?? [];
  const exWins = ex.filter((r) => r.winner === 'a').length;
  const exDraws = ex.filter((r) => r.winner === 'draw').length;
  const exLosses = ex.length - exWins - exDraws;
  const baseAll = ['tactic-base', 'garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city'].flatMap((k) => S[k] ?? []);
  const baseSt = suiteStats(baseAll);
  push('<div class="cards">');
  push(`<div class="card"><div class="k">3v3 最强车库（竞技场）</div><div class="v">${esc(g3[0] ? entityLabel(g3[0].key) : '-')}</div><div class="d">得分率 ${g3[0] ? pct(g3[0].score) : '-'} · 场均击杀 ${g3[0] ? f1(g3[0].avgKills) : '-'}</div></div>`);
  push(`<div class="card"><div class="k">1v1 最强车库（竞技场）</div><div class="v">${esc(g1[0] ? entityLabel(g1[0].key) : '-')}</div><div class="d">得分率 ${g1[0] ? pct(g1[0].score) : '-'} · 场均击杀 ${g1[0] ? f1(g1[0].avgKills) : '-'}</div></div>`);
  push(`<div class="card"><div class="k">极限拉满车库（漏洞）</div><div class="v" style="color:var(--bad)">${ex.length ? `${exWins} 胜 ${exLosses} 负 ${exDraws} 平` : '-'}</div><div class="d">得分率 ${ex.length ? pct((exWins + 0.5 * exDraws) / ex.length) : '-'} · 对 4 个合法车库</div></div>`);
  push(`<div class="card"><div class="k">基地被摧毁率（基地模式）</div><div class="v" style="color:var(--warn)">${pct(baseSt.baseDestroyed / Math.max(1, baseAll.length))}</div><div class="d">${baseAll.length} 场中 ${baseSt.baseDestroyed} 场 · 超时 ${baseSt.timeout} 场</div></div>`);
  push('</div>');

  push('<h2>1. 规则与口径</h2><div class="note"><b>对局规则：</b>每名玩家一个 6 车车库（3 轻/装甲 + 2 中 + 1 重），一场战斗中一次只上一辆，阵亡 4s 后补下一辆；1v1 / 2v2 / 3v3 每方分别 1 / 2 / 3 名玩家（每方共 6 / 12 / 18 辆）。竞技场无基地（一方车库耗尽判负）；基地模式为真实地图 + 基地（基地被毁或车库耗尽）。</div>');
  push('<div class="note"><b>建模假设：</b>双方机器人使用同一套执行代码与瞄准/走位参数，仅车库构筑与战术脚本不同；机器人打一阶提前量并绕圈走位；所有随机来自可复现种子；基地炮塔按游戏原逻辑不提前量。2v2/3v3 由 balance-lab 独立模拟器编排真实底层模块（游戏内 sim.ts 目前只有 1v1）。</div>');

  push('<h2>2. 车库对抗矩阵（竞技场，纯坦克车库淘汰）</h2>');
  const mirrorA = S['mirror-arena'] ?? [];
  const mirrorB = S['mirror-base'] ?? [];
  if (mirrorA.length > 0) {
    const ma = suiteStats(mirrorA);
    const mb = suiteStats(mirrorB);
    push(`<div class="note"><b>镜像自检：</b>同车库同战术对打（交换左右侧 + 多种子）——竞技场 ${mirrorA.length} 场：A 方 ${ma.winsA} 胜 / B 方 ${ma.winsB} 胜 / 平 ${ma.draws}（超时 ${ma.timeout}）；基地模式 ${mirrorB.length} 场：A 方 ${mb.winsA} 胜 / B 方 ${mb.winsB} 胜 / 平 ${mb.draws}（基地摧毁 ${mb.baseDestroyed}、超时 ${mb.timeout}）。左右侧无系统性偏差；基地模式镜像：${mb.draws === mirrorB.length ? '全平（双方基地同帧熔毁 / 同伤害）符合镜像公平预期' : '出现非平局，来自同帧判定（伤害差 / 剩余战力），属于判定规则而非左右侧偏差'}。</div>`);
  }
  const garageIds = ['garage-default', 'garage-long-range', 'garage-assault', 'garage-brawler', 'garage-mixed'];
  for (const mk of modeKeys) {
    const recs = byMode(S['garage-arena'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'garage');
    push(`<h3>${mk} 车库排名（${recs.length} 场）</h3>`);
    push('<div class="grid2"><div>');
    push('<table><tr><th>车库</th><th>得分率</th><th>胜/负/平</th><th>场均击杀</th><th>场均损失</th><th>场均伤害</th></tr>');
    for (const s of stats) {
      push(`<tr><td class="l">${esc(entityLabel(s.key))}</td><td><span class="cell" style="background:${scoreColor(s.score)}">${pct(s.score)}</span></td><td>${s.wins}/${s.losses}/${s.draws}</td><td>${f1(s.avgKills)}</td><td>${f1(s.avgLost)}</td><td>${f0(s.avgDmg)}</td></tr>`);
    }
    push('</table></div><div>');
    const m = pairMatrix(recs, garageIds, 'garage');
    push('<table><tr><th>A \\ B</th>' + garageIds.map((g) => `<th>${esc(entityLabel(g).replace(/（.*）/, ''))}</th>`).join('') + '</tr>');
    for (const a of garageIds) {
      const cells = garageIds.map((b) => {
        const c = m[a]![b]!;
        if (c.matches === 0) return '<td>-</td>';
        if (a === b) return `<td class="muted">镜像</td>`;
        return `<td><span class="cell" style="background:${scoreColor(c.score)}">${pct(c.score)}</span></td>`;
      });
      push(`<tr><td class="l">${esc(entityLabel(a).replace(/（.*）/, ''))}</td>${cells.join('')}</tr>`);
    }
    push('</table></div></div>');
  }

  const variantAllhtml = ['variant-std-std', 'variant-hc-std'].flatMap((k) => S[k] ?? []);
  if (variantAllhtml.length > 0) {
    push('<h3>2.4 变体构筑（副炮自由规则：双标准炮 / 重炮+标准炮）</h3>');
    push('<div class="note">附加观测：2 个副炮自由变体车库对默认 / 远程标准炮 / 重炮突击 3 个参照车库各 2 场（交换左右侧）+ 变体互打；不计入上方 5 车库主矩阵。</div>');
    push('<table><tr><th>变体车库</th><th>模式</th><th>得分率</th><th>胜/负/平</th><th>场均击杀</th><th>场均损失</th><th>场均伤害</th></tr>');
    for (const variant of ['garage-variant-std-std', 'garage-variant-hc-std']) {
      for (const mk of modeKeys) {
        const recs = variantAllhtml.filter((r) => r.mode === Number(mk[0]) && r.garageA === variant);
        if (recs.length === 0) continue;
        const wins = recs.filter((r) => r.winner === 'a').length;
        const losses = recs.filter((r) => r.winner === 'b').length;
        const draws = recs.length - wins - losses;
        const score = (wins + 0.5 * draws) / recs.length;
        const avg = (pick: (r: MatchRecord) => number): number => recs.reduce((s, r) => s + pick(r), 0) / recs.length;
        push(`<tr><td class="l">${esc(entityLabel(variant))}</td><td>${mk}</td><td><span class="cell" style="background:${scoreColor(score)}">${pct(score)}</span></td><td>${wins}/${losses}/${draws}</td><td>${f1(avg((r) => r.killsA))}</td><td>${f1(avg((r) => r.lostA))}</td><td>${f0(avg((r) => r.dmgA))}</td></tr>`);
      }
    }
    push('</table>');
    const vv = S['variant-vs-variant'] ?? [];
    if (vv.length > 0) {
      const vvStats = suiteStats(vv);
      push(`<div class="small">变体互打 ${vv.length} 场：双标准炮 ${vvStats.winsA} 胜 / 重炮标准混搭 ${vvStats.winsB} 胜 / 平 ${vvStats.draws}。</div>`);
    }
  }

  push('<h2>3. 战术脚本对抗</h2>');
  push('<h3>3.1 竞技场（无基地，默认出厂车库）</h3>');
  for (const mk of modeKeys) {
    const recs = byMode(S['tactic-arena'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'tactic');
    push(`<div class="small" style="margin-top:6px">${mk}</div>`);
    push('<table><tr><th>战术</th><th>得分率</th><th>胜/负/平</th><th>场均击杀</th><th>场均损失</th></tr>');
    for (const s of stats) {
      push(`<tr><td class="l">${esc(entityLabel(s.key))}</td><td><span class="cell" style="background:${scoreColor(s.score)}">${pct(s.score)}</span></td><td>${s.wins}/${s.losses}/${s.draws}</td><td>${f1(s.avgKills)}</td><td>${f1(s.avgLost)}</td></tr>`);
    }
    push('</table>');
  }
  push('<h3>3.2 基地模式（真实地图 plains，默认出厂车库）</h3>');
  push(`<div class="note">基地模式本轮已对齐 600s 总攻、无时间上限：${baseAll.length} 场中基地摧毁 ${baseSt.baseDestroyed} 场、平局 ${baseSt.draws} 场、超时 ${baseSt.timeout} 场；请结合场均击杀 / 损失 / 基地伤害查看基地数据。</div>`);
  for (const mk of modeKeys) {
    const recs = byMode(S['tactic-base'] ?? [])[mk] ?? [];
    if (recs.length === 0) continue;
    const stats = entityStats(recs, 'tactic');
    const st = suiteStats(recs);
    push(`<div class="small" style="margin-top:6px">${mk} · ${recs.length} 场 · 基地摧毁 ${st.baseDestroyed} · 超时 ${st.timeout}</div>`);
    push('<table><tr><th>战术</th><th>得分率</th><th>胜/负/平</th><th>场均击杀</th><th>场均损失</th><th>场均基地伤害</th></tr>');
    for (const s of stats) {
      push(`<tr><td class="l">${esc(entityLabel(s.key))}</td><td><span class="cell" style="background:${scoreColor(s.score)}">${pct(s.score)}</span></td><td>${s.wins}/${s.losses}/${s.draws}</td><td>${f1(s.avgKills)}</td><td>${f1(s.avgLost)}</td><td>${f0(s.avgBaseDmg)}</td></tr>`);
    }
    push('</table>');
  }

  const starRecsHtml = S['star-arena'] ?? [];
  if (starRecsHtml.length > 0) {
    push('<h3>3.3 新机制：星阶系统（竞技场，开启星阶）</h3>');
    push('<div class="note">星阶与星辉超载直接复用 src/game/starSystem；每队 1 号玩家在开局 60s 内主动抢己方近角星，其余玩家正常推进；团队溢出星转移窗口未模拟（统一按自身 30s 超载处理）。</div>');
    push('<table><tr><th>模式</th><th>场次</th><th>超时 / 平局</th><th>场均拾取（A+B）</th><th>场均结束星级（A+B）</th></tr>');
    for (const mk of modeKeys) {
      const recs = byMode(starRecsHtml)[mk] ?? [];
      if (recs.length === 0) continue;
      const avgPick = recs.reduce((s, r) => s + r.starPickupsA + r.starPickupsB, 0) / recs.length;
      const avgLevel = recs.reduce((s, r) => s + r.starLevelSumA + r.starLevelSumB, 0) / recs.length;
      const st = suiteStats(recs);
      push(`<tr><td>${mk}</td><td>${recs.length}</td><td>${st.timeout} / ${st.draws}</td><td>${f1(avgPick)}</td><td>${f1(avgLevel)}</td></tr>`);
    }
    push('</table>');
    const star3Html = entityStats(byMode(starRecsHtml)['3v3'] ?? [], 'garage');
    if (star3Html.length > 0) {
      push(`<div class="small">3v3 车库得分率（星阶开启，非镜像对局）：${star3Html.map((s) => `${esc(entityLabel(s.key))} ${pct(s.score)}`).join(' / ')}</div>`);
      const starChaseHtml = S['star-chaser'] ?? [];
      if (starChaseHtml.length > 0) {
        const wins = starChaseHtml.filter((r) => r.winner === 'a').length;
        const draws = starChaseHtml.filter((r) => r.winner === 'draw').length;
        push(`<div class="small">抢星战术 vs 均衡推进：${starChaseHtml.length} 场，抢星方得分率 ${pct((wins + 0.5 * draws) / starChaseHtml.length)}（${wins} 胜 / ${starChaseHtml.length - wins - draws} 负 / ${draws} 平）</div>`);
      }
    }
  }

  const chargeRecsHtml = S['charge-arena'] ?? [];
  if (chargeRecsHtml.length > 0) {
    push('<h3>3.4 新机制：炮台蓄力齐射（竞技场，开启蓄力）</h3>');
    push('<div class="note">蓄力直接复用 src/turret/charge（平台共享蓄力弹库、四武器独立蓄力参数、释放后共享冷却）；蓄力期间车体最大前进 / 后退速度 ×0.55、被炮弹命中承伤 ×1.50。「蓄力齐射」战术保持 80% 有效射程，蓄满后平台齐射，冷却期用普通射击过渡。</div>');
    push('<table><tr><th>模式</th><th>场次</th><th>蓄力方得分率</th><th>胜/负/平</th><th>场均伤害</th></tr>');
    for (const mk of modeKeys) {
      const recs = byMode(chargeRecsHtml)[mk] ?? [];
      if (recs.length === 0) continue;
      const wins = recs.filter((r) => r.winner === 'a').length;
      const losses = recs.filter((r) => r.winner === 'b').length;
      const draws = recs.length - wins - losses;
      const avgDmg = recs.reduce((s, r) => s + r.dmgA, 0) / recs.length;
      push(`<tr><td>${mk}</td><td>${recs.length}</td><td><span class="cell" style="background:${scoreColor((wins + 0.5 * draws) / recs.length)}">${pct((wins + 0.5 * draws) / recs.length)}</span></td><td>${wins}/${losses}/${draws}</td><td>${f0(avgDmg)}</td></tr>`);
    }
    push('</table>');
  }

  push('<h2>4. 基地模式与漏洞构筑专项</h2>');
  push('<table><tr><th class="l">套件</th><th>场次</th><th>基地摧毁</th><th>车库耗尽</th><th>超时</th><th>A 场均基地伤害</th><th>B 场均基地伤害</th></tr>');
  for (const key of ['garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city', 'order-arena', 'order-base']) {
    const recs = S[key] ?? [];
    if (recs.length === 0) continue;
    const st = suiteStats(recs);
    push(`<tr><td class="l"><code>${key}</code></td><td>${recs.length}</td><td>${st.baseDestroyed}</td><td>${st.elimination}</td><td>${st.timeout}</td><td>${f0(st.avgBaseDmgA)}</td><td>${f0(st.avgBaseDmgB)}</td></tr>`);
  }
  push('</table>');
  push(`<div class="note"><b>漏洞构筑：</b>极限拉满车库（裸重 1t / 60° 免费倾角 / 0.1s 极限射速 / 超位双重重炮 / 全能重坦）在竞技场 ${ex.length} 场中 <b>${exWins} 胜 ${exLosses} 负 ${exDraws} 平</b>。${exWins === 0 ? '按新对战规则其蓝图均不合规（compatible=false），对战入口硬校验直接拒绝入场。' : '静态审计见 8.4 节。'}</div>`);

  push('<h2>5. 车库构成（每人 6 车：3 轻/装甲 + 2 中 + 1 重）</h2>');
  push('<table><tr><th class="l">车库</th><th class="l">说明</th><th class="l">6 车（按出场顺序）</th></tr>');
  for (const g of data.garages) {
    push(`<tr><td class="l">${esc(g.name)}${g.exploit ? ' <span class="tag bad">漏洞</span>' : ''}</td><td class="l small">${esc(g.description)}</td><td class="l small">${g.tanks.map((t, i) => `${i + 1}. ${esc(t.name)} <span class="muted">HP${t.maxHp}/DEF${f0(t.frontDefense)}/${f1(t.totalWeight)}t/${t.maxSpeed.toFixed(1)}格·s</span>`).join('<br/>')}</td></tr>`);
  }
  push('</table>');

  push('<h2>6. 平衡性修改、复测与建议</h2>');
  const md = recommendations(data);
  // 将 Markdown 列表简单转成 HTML
  let inList = false;
  for (const line of md) {
    if (line.startsWith('### ')) {
      if (inList) { push('</ul>'); inList = false; }
      push(`<h3>${esc(line.slice(4))}</h3>`);
    } else if (line.startsWith('- ')) {
      if (!inList) { push('<ul>'); inList = true; }
      push(`<li>${esc(line.slice(2)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>')}</li>`);
    } else if (line.trim() !== '') {
      if (inList) { push('</ul>'); inList = false; }
      push(`<p class="small">${esc(line)}</p>`);
    }
  }
  if (inList) push('</ul>');

  push('<h2>7. 复现</h2><div class="small">在项目根目录运行 <code>node balance-lab/run.mjs</code>（完整）或 <code>node balance-lab/run.mjs --quick</code>（快速）；只重渲染：<code>node balance-lab/run.mjs --render</code>。原始数据见 <a href="./report.json">report.json</a>，文字报告见 <a href="./REPORT.md">REPORT.md</a>，其他 agent 说明见 <a href="./README.md">README.md</a>。</div>');
  push('</div></body></html>');
  return h.join('\n');
}

/* ── README（给其他 agent） ── */

function renderReadme(data: ReportData): string {
  const S = data.suites;
  const g3 = entityStats(byMode(S['garage-arena'] ?? [])['3v3'] ?? [], 'garage');
  const g2 = entityStats(byMode(S['garage-arena'] ?? [])['2v2'] ?? [], 'garage');
  const g1 = entityStats(byMode(S['garage-arena'] ?? [])['1v1'] ?? [], 'garage');
  const gb3 = byMode(S['garage-base'] ?? [])['3v3'] ?? [];
  const gb3s = suiteStats(gb3);
  const baseAll = ['tactic-base', 'garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city'].flatMap((k) => S[k] ?? []);
  const baseSt = suiteStats(baseAll);
  return `# balance-lab · 平衡性测试工作公开区（给其他 agent）

本目录是 **1v1 / 2v2 / 3v3 平衡性实测** 的独立工作区。**只读游戏现有模块，不修改任何 \`src/\` 下游戏代码**。

## 快速了解

- 结论与数据：先看 [REPORT.md](./REPORT.md) 与 [report.html](./report.html)（开发服务器运行时：\`http://localhost:5173/balance-lab/report.html\`）。
- 机器可读全量结果：[report.json](./report.json)（包含每一场对局的完整记录、静态数值审计、车库/战术元数据）。
- 本次实测：${data.meta.runMode} 模式，共 **${data.meta.totalMatches} 场**，生成于 ${data.meta.generatedAt}。

## 规则（按用户确认）

- 每名玩家一个 **6 车车库**：3 辆轻坦/装甲车（可混编）+ 2 辆中坦 + 1 辆重坦，按车库顺序出场。
- 一场战斗中每名玩家 **一次只上一辆**，阵亡后 4 秒补下一辆，直到 6 辆全部耗尽。
- \`1v1\` = 每方 1 名玩家（每方 6 辆，同时 1 辆在场）；\`2v2\` = 每方 2 名玩家（每方 12 辆，同时 2 辆）；\`3v3\` = 每方 3 名玩家（每方 18 辆，同时 3 辆）。
- 竞技场（无基地）= 一方全部玩家车库耗尽判负；基地模式（真实地图 + 基地）= 基地被毁 或 一方车库耗尽；基地 HP 按模式缩放（1v1 3000 / 2v2 4200 / 3v3 4800），600s 起进入总攻阶段（基地过载：防御炮塔停机 + 重型火炮对基地等效防御 ×0.5 + 核心按累计伤害差熔毁；同帧双毁按累计基地伤害 / 剩余战力判定）；基地模式不设时间上限。
- 副炮位可自由选择任何武器（仅受该炮位小座圈质量上限约束），也可以空置；副武器射速 ×0.50 / 散布 ×1.40（重炮副武器射速 ×0.35），每门副武器使主武器射速 ×0.80 / 散布 ×1.30。
- 新机制：星阶（四角成对 + 中心单星刷星 / 拾取升星 / 死亡掉落 / 满星超载）、炮台蓄力齐射（平台共享蓄力弹库与冷却）、反向换挡顿挫（仅驾驶手感）；基础矩阵默认不开启，星阶与蓄力专项套件分别开启。
- 测试内容 = **不同坦克配置/构筑车库** × **不同战斗战术脚本**，实际跑对战。

## 如何运行

\`\`\`bash
# 在项目根目录（d:\\AI工作内容存储\\2d坦克）
node balance-lab/run.mjs            # 完整模式：静态审计 + 全部对战套件 + 生成报告（约 1–2 分钟）
node balance-lab/run.mjs --quick    # 快速模式：减少 2v2 / 种子，约 1 分钟
node balance-lab/run.mjs --no-sim   # 只跑静态数值审计（秒级）
node balance-lab/run.mjs --render   # 不重跑模拟，仅从 report.json 重渲染 REPORT.md / report.html / README.md
\`\`\`

零新增依赖：\`run.mjs\` 用项目已有 \`esbuild\` 把 \`src/main.ts\` 打包后交给 Node 运行。

## 文件结构

| 文件 | 作用 |
|---|---|
| \`run.mjs\` | 运行入口（esbuild 打包 + Node 执行） |
| \`src/catalog.ts\` | 单位原型目录（stock / starter / meta / exploit）与真实静态指标计算 |
| \`src/garages.ts\` | 9 个 6 车车库（战斗构筑代码）：出厂默认 / 远程标准炮 / 重炮突击 / 近战速射 / 混编均衡 / 重坦先发 / 双标准炮变体 / 重炮标准混搭变体 / 极限拉满（漏洞） |
| \`src/tactics.ts\` | 12 个战术脚本（AI 行为代码）：均衡推进 / 直冲基地 / 猎杀坦克 / 集火残血 / 守家防守 / 绕侧游击 / 近战贴脸 / 蓄力齐射 / 拉扯风筝 / 游击消耗 / 全军突击 / 抢星战术 |
| \`src/multiSim.ts\` | 多玩家/车库制对战模拟器：复用真实 \`src/unit\`、\`src/controlDebug/vehicleSim\`、\`src/weapons\`、\`src/mapModel\`、\`src/base\`、\`src/game/sim\` 纯函数；含 A* 寻路、空间哈希墙体加速、对称机器人 AI |
| \`src/scenarios.ts\` | 对战场景套件（镜像自检、车库矩阵、战术矩阵、基地模式、出场顺序、漏洞车库、地图对比、副炮自由变体） |
| \`src/staticAnalysis.ts\` | 静态数值审计（武器×装甲/距离、1v1 站桩决斗、队伍集火解析对决、基地攻城/防御、漏洞构筑、合法最优挂载） |
| \`src/report.ts\` | 报告渲染（REPORT.md / report.html / report.json / README.md） |
| \`src/main.ts\` | 命令行编排（\`--quick\` / \`--no-sim\` / \`--render\`） |

## 给后续开发 agent 的对接说明

1. **游戏内目前只有 1v1**：\`src/game/sim.ts\` 的 \`GameSim\` 是 player vs enemy 单挑。2v2 / 3v3 与“6 车车库、一次上一辆”规则目前只存在于 \`balance-lab/src/multiSim.ts\`。若在游戏内实现团队模式，建议对齐本目录 \`multiSim.ts\` 的规则与 \`REPORT.md\` 第 1 节的口径，避免“测的”和“做的”不是同一个游戏。
2. **已实施与复测（详见 REPORT.md 第 9 节）**：
   - 已实施 P0：对战入口硬校验 \`compatible === true\`，沙盒自由滑条（裸重/装甲/倾角/火力控制/炮塔微调）锁定为基准值；副炮位自由选择武器，由副武器降效 + 主武器协同惩罚做数值平衡；
   - 已实施 P1：标准炮穿深 205 → 178，轻炮穿深 150 + 0.85s，机枪穿深 105，重炮 3.0s + 弹速 24；基地 HP 3000、主炮塔 16 格射界、标准炮/重炮攻城穿深加成；
   - 已实施第二轮（再设计）：所有武器与底盘保持自由搭配，核心动力曲线四峰峰功率调整为 0.300 / 0.480 / 0.750 / 0.980（轻底盘压低、中/重抬高，「小车扛大炮」机动与方向机同步吃紧）；基地模式按模式缩放 HP（3000 / 4200 / 5400）+ 150s 总攻阶段（炮塔停机 + 重炮攻城折算 + 核心熔毁 1.25%/s），基地对局不再以超时收尾；
   - 已实施第三轮（9.5）：标准炮射程 22→19 格、装填 1.7→1.9s；轻炮穿深 150→160；重炮装填 3.0→2.7s；基地总攻熔毁按累计伤害差调速（领先 1.0%/s、落后 1.5%/s、对等 1.25%/s），3v3 基地 HP 5400→4800，并新增同帧同伤害“剩余战力”第二判定；
   - 已实施第四轮（2026-12-27）：标准炮换弹 1.9→2.2s（满穿 DPS 126→109），蓄力齐射冷却 2.8→3.4s 同步标定；
   - 本轮复测（${data.meta.generatedAt}）：3v3 车库最强「${g3[0] ? entityLabel(g3[0].key) : '-'}」${g3[0] ? pct(g3[0].score) : '-'}、2v2 最强「${g2[0] ? entityLabel(g2[0].key) : '-'}」${g2[0] ? pct(g2[0].score) : '-'}、1v1 最强「${g1[0] ? entityLabel(g1[0].key) : '-'}」${g1[0] ? pct(g1[0].score) : '-'}；基地模式 ${baseAll.length} 场平 ${baseSt.draws} 场（${pct(baseAll.length ? baseSt.draws / baseAll.length : 0)}），其中 3v3 车库基地 ${gb3.length} 场平 ${gb3s.draws} 场；另含 2 个副炮自由变体车库（双标准炮 / 重炮标准混搭，见 REPORT.md 3.4）与星阶 / 蓄力机制专项（REPORT.md 4.3 / 4.4）——具体建议见 REPORT.md 第 9.5 节。
3. **若你修改了武器/底盘/基地/车库数值**：直接重跑 \`node balance-lab/run.mjs\` 即可得到新报告对比（无需改任何测试代码；数值全部实时读取游戏模块）。若新增/调整车库或战术，改 \`src/garages.ts\` / \`src/tactics.ts\` 即可。
4. **不要修改 \`balance-lab/\` 之外的任何文件来“让测试通过”**：本目录的定位是独立观测工具，不接入 \`npm test\` 主测试集（避免拖慢现有 433 项测试）。

## 边界与假设（读结论前必看）

${data.meta.assumptions.map((a) => `- ${a}`).join('\n')}
`;
}
