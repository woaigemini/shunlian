/**
 * 静态平衡分析（全部调用游戏真实公式层：evaluateHit / evaluateKill / assembleUnit / computeUnitSurvival / 基地规格）
 *
 * 产出：
 * 1. 出厂单位属性表
 * 2. 武器 × 装甲/距离 矩阵（单发伤害、发数、击杀耗时、有效 DPS）
 * 3. 1v1 站桩决斗矩阵（同时开火，谁先击毁谁）
 * 4. 队伍集火解析对决（1v1 / 2v2 / 3v3 阵容矩阵，连续持续火力模型）
 * 5. 基地攻城 / 防御数值审计
 * 6. 自由滑条与违规构筑漏洞审计
 * 7. 武器生态位与同底盘最优合法挂载审计
 */

import {
  assembleUnit,
  computeUnitSurvival,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  type AssembledUnit,
  type UnitSurvivalStats,
} from '../../src/unit';
import { SECONDARY_SLOT_ALLOWED_WEAPONS } from '../../src/unit/assembly';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../../src/weapons/catalog';
import {
  evaluateHit,
  evaluateKill,
  weaponSustainedShotsPerSecond,
  weaponCycleDuration,
} from '../../src/weapons/formulas';
import type { WeaponKind, WeaponSpec } from '../../src/weapons/types';
import {
  BASE_SPEC,
  BASE_TURRET_SPEC,
  BASE_SECONDARY_TURRET_SPEC,
  baseSiegeRange,
  evaluateWeaponAgainstBase,
} from '../../src/base';
import {
  ARCHETYPES,
  archetypeById,
  computeMetrics,
  type UnitMetrics,
} from './catalog';

export interface LoadedUnit {
  arch: UnitArchetype;
  assembled: AssembledUnit;
  surv: UnitSurvivalStats;
  metrics: UnitMetrics;
  weaponSpecs: WeaponSpec[];
}

const loadedCache = new Map<string, LoadedUnit>();

export function loadUnit(id: string): LoadedUnit {
  const cached = loadedCache.get(id);
  if (cached) return cached;
  const arch = archetypeById(id);
  const assembled = assembleUnit(arch.blueprint);
  const surv = computeUnitSurvival(assembled);
  const metrics = computeMetrics(arch);
  const weaponSpecs = assembled.slots
    .filter((slot) => slot.installed && slot.firepower)
    .map((slot) => slot.firepower!.weapon);
  const loaded: LoadedUnit = { arch, assembled, surv, metrics, weaponSpecs };
  loadedCache.set(id, loaded);
  return loaded;
}

/* ───────────────────────── 单武器 / 多武器精确击杀时间 ───────────────────────── */

/** 某武器从 t=0 首发开始，到 maxTime 内的所有开火时刻（与 GameSim 换弹/冷却模型一致） */
function shotTimes(weapon: WeaponSpec, maxTime: number): number[] {
  const n = Math.max(1, Math.floor(weapon.magazineSize));
  const fi = Math.max(0, weapon.fireInterval);
  const reload = Math.max(0, weapon.reloadTime);
  const cycle = (n - 1) * fi + reload;
  const out: number[] = [];
  if (cycle <= 1e-9) {
    out.push(0);
    return out;
  }
  for (let c = 0; c * cycle <= maxTime + 1e-9; c += 1) {
    for (let k = 0; k < n; k += 1) {
      const t = c * cycle + k * fi;
      if (t > maxTime + 1e-9) return out;
      out.push(t);
    }
  }
  return out;
}

export interface TtkResult {
  time: number;
  shots: number;
  damagePerShot: number[];
  perWeaponDps: number[];
}

/** 一组武器同时开火击毁指定 HP / DEF / 距离目标所需时间（精确按弹匣/换弹/首发时刻模拟） */
export function timeToKill(
  weapons: readonly WeaponSpec[],
  targetHp: number,
  targetDefense: number,
  distance: number,
  maxTime = 180,
): TtkResult {
  const damagePerShot = weapons.map((w) => evaluateHit(w, targetDefense, { distance }).damage);
  const perWeaponDps = weapons.map(
    (w, i) => damagePerShot[i]! * weaponSustainedShotsPerSecond(w),
  );
  const totalDps = perWeaponDps.reduce((a, b) => a + b, 0);
  if (targetHp <= 0) return { time: 0, shots: 0, damagePerShot, perWeaponDps };
  if (totalDps <= 1e-9) {
    return { time: Number.POSITIVE_INFINITY, shots: Number.POSITIVE_INFINITY, damagePerShot, perWeaponDps };
  }

  const events: Array<{ t: number; dmg: number }> = [];
  weapons.forEach((w, i) => {
    const dmg = damagePerShot[i]!;
    if (dmg <= 0) return;
    for (const t of shotTimes(w, maxTime)) events.push({ t, dmg });
  });
  events.sort((a, b) => a.t - b.t);

  let acc = 0;
  let shots = 0;
  for (const ev of events) {
    acc += ev.dmg;
    shots += 1;
    if (acc >= targetHp - 1e-9) {
      return { time: ev.t, shots, damagePerShot, perWeaponDps };
    }
  }
  return { time: Number.POSITIVE_INFINITY, shots: Number.POSITIVE_INFINITY, damagePerShot, perWeaponDps };
}

/** 某单位以给定距离攻击目标单位的精确击杀耗时 */
export function unitTtk(attackerId: string, defenderId: string, distance: number): TtkResult {
  const attacker = loadUnit(attackerId);
  const defender = loadUnit(defenderId);
  return timeToKill(attacker.weaponSpecs, defender.surv.maxHullHp, defender.surv.hullDefense, distance);
}

/* ───────────────────────── 1. 出厂属性表 ───────────────────────── */

export function buildChassisTable(): UnitMetrics[] {
  return ['stock-car', 'stock-light', 'stock-medium', 'stock-heavy'].map((id) => loadUnit(id).metrics);
}

/* ───────────────────────── 2. 武器 × 装甲/距离 矩阵 ───────────────────────── */

export interface WeaponMatrixRow {
  weapon: WeaponKind;
  weaponName: string;
  targetId: string;
  targetName: string;
  targetDefense: number;
  targetHp: number;
  distance: number;
  damagePerShot: number;
  sustainedDps: number;
  shotsToKill: number;
  timeToKill: number;
  penetrationLevel: string;
}

const MATRIX_TARGETS = [
  'stock-car',
  'stock-light',
  'stock-medium',
  'stock-heavy',
  'exploit-slope-heavy200',
] as const;
const MATRIX_DISTANCES = [0, 8, 13, 18, 22] as const;

export function buildWeaponMatrix(): WeaponMatrixRow[] {
  const rows: WeaponMatrixRow[] = [];
  for (const kind of WEAPON_ORDER) {
    const weapon = WEAPON_CATALOG[kind];
    for (const targetId of MATRIX_TARGETS) {
      const target = loadUnit(targetId);
      for (const distance of MATRIX_DISTANCES) {
        const hit = evaluateHit(weapon, target.surv.hullDefense, { distance });
        const kill = evaluateKill(weapon, target.surv.hullDefense, {
          distance,
          targetHp: target.surv.maxHullHp,
        });
        rows.push({
          weapon: kind,
          weaponName: weapon.name,
          targetId,
          targetName: target.metrics.name,
          targetDefense: target.surv.hullDefense,
          targetHp: target.surv.maxHullHp,
          distance,
          damagePerShot: round2(hit.damage),
          sustainedDps: round2(hit.damage * weaponSustainedShotsPerSecond(weapon)),
          shotsToKill: Number.isFinite(kill.shots) ? kill.shots : -1,
          timeToKill: Number.isFinite(kill.timeToKill) ? round2(kill.timeToKill) : -1,
          penetrationLevel: hit.penetrationLevel,
        });
      }
    }
  }
  return rows;
}

/* ───────────────────────── 3. 1v1 站桩决斗矩阵 ───────────────────────── */

export interface DuelRow {
  a: string;
  aName: string;
  b: string;
  bName: string;
  distance: number;
  ttkA: number;
  ttkB: number;
  winner: 'a' | 'b' | 'draw';
  /** 胜者剩余血量比例（按同时开火、连续伤害折算） */
  winnerHpRatio: number;
  margin: number;
}

export function buildStockDuels(distances: readonly number[] = [0, 10, 16, 20]): DuelRow[] {
  const ids = ['stock-car', 'stock-light', 'stock-medium', 'stock-heavy'];
  const rows: DuelRow[] = [];
  for (const distance of distances) {
    for (const a of ids) {
      for (const b of ids) {
        const aTtk = unitTtk(a, b, distance).time;
        const bTtk = unitTtk(b, a, distance).time;
        let winner: 'a' | 'b' | 'draw' = 'draw';
        let winnerHpRatio = 0;
        if (Number.isFinite(aTtk) && Number.isFinite(bTtk)) {
          if (aTtk < bTtk - 1e-6) {
            winner = 'a';
            winnerHpRatio = Math.max(0, 1 - aTtk / bTtk);
          } else if (bTtk < aTtk - 1e-6) {
            winner = 'b';
            winnerHpRatio = Math.max(0, 1 - bTtk / aTtk);
          }
        } else if (Number.isFinite(aTtk)) {
          winner = 'a';
          winnerHpRatio = 1;
        } else if (Number.isFinite(bTtk)) {
          winner = 'b';
          winnerHpRatio = 1;
        }
        rows.push({
          a,
          aName: loadUnit(a).metrics.name,
          b,
          bName: loadUnit(b).metrics.name,
          distance,
          ttkA: Number.isFinite(aTtk) ? round2(aTtk) : -1,
          ttkB: Number.isFinite(bTtk) ? round2(bTtk) : -1,
          winner,
          winnerHpRatio: round2(winnerHpRatio),
          margin: Number.isFinite(aTtk) && Number.isFinite(bTtk) ? round2(Math.abs(aTtk - bTtk)) : -1,
        });
      }
    }
  }
  return rows;
}

/* ───────────────────────── 4. 队伍集火解析对决 ───────────────────────── */

export interface FocusDuelResult {
  winner: 'a' | 'b' | 'draw';
  time: number;
  survivorsA: number;
  survivorsB: number;
  hpA: number;
  hpB: number;
  /** 双方首个阵亡时刻 */
  firstDeath: number;
}

/** 单位对指定目标的持续有效 DPS（真实 evaluateHit + 持续射速） */
export function unitDpsVs(attackerId: string, defenderId: string, distance: number): number {
  const attacker = loadUnit(attackerId);
  const defender = loadUnit(defenderId);
  let dps = 0;
  for (const w of attacker.weaponSpecs) {
    const hit = evaluateHit(w, defender.surv.hullDefense, { distance });
    dps += hit.damage * weaponSustainedShotsPerSecond(w);
  }
  return dps;
}

interface TeamMember {
  id: string;
  hp: number;
  maxHp: number;
}

/**
 * 解析集火对决：双方同时开火、各自选择“最快能击毁”的敌方目标集火，连续持续火力模型。
 * 忽略：站位/视线/机动/首发爆发/弹匣相位/基地/殉爆。用于大规模阵容矩阵初筛，动态模拟器做复核。
 */
export function focusDuel(
  teamA: readonly string[],
  teamB: readonly string[],
  distance: number,
): FocusDuelResult {
  const a: TeamMember[] = teamA.map((id) => {
    const hp = loadUnit(id).surv.maxHullHp;
    return { id, hp, maxHp: hp };
  });
  const b: TeamMember[] = teamB.map((id) => {
    const hp = loadUnit(id).surv.maxHullHp;
    return { id, hp, maxHp: hp };
  });
  let time = 0;
  let firstDeath = -1;
  const startHpA = a.reduce((s, u) => s + u.hp, 0);
  const startHpB = b.reduce((s, u) => s + u.hp, 0);

  const pickTarget = (attackers: TeamMember[], defenders: TeamMember[]): { target: TeamMember; ttk: number } | null => {
    if (attackers.length === 0 || defenders.length === 0) return null;
    let best: { target: TeamMember; ttk: number } | null = null;
    for (const target of defenders) {
      const dps = attackers.reduce((sum, u) => sum + unitDpsVs(u.id, target.id, distance), 0);
      const ttk = dps > 1e-9 ? target.hp / dps : Number.POSITIVE_INFINITY;
      if (!best || ttk < best.ttk - 1e-9) best = { target, ttk };
    }
    return best;
  };

  for (let guard = 0; guard < 200; guard += 1) {
    if (a.length === 0 || b.length === 0) break;
    const ta = pickTarget(a, b);
    const tb = pickTarget(b, a);
    if (!ta || !tb) break;
    if (!Number.isFinite(ta.ttk) && !Number.isFinite(tb.ttk)) {
      time = Number.POSITIVE_INFINITY;
      break;
    }
    const dt = Math.min(ta.ttk, tb.ttk);
    time += dt;
    ta.target.hp -= dt * (ta.ttk > 0 ? ta.target.hp / ta.ttk : 0);
    tb.target.hp -= dt * (tb.ttk > 0 ? tb.target.hp / tb.ttk : 0);
    if (ta.ttk <= tb.ttk + 1e-9) {
      ta.target.hp = 0;
      const idx = b.indexOf(ta.target);
      if (idx >= 0) b.splice(idx, 1);
      if (firstDeath < 0) firstDeath = time;
    }
    if (tb.ttk <= ta.ttk + 1e-9) {
      tb.target.hp = 0;
      const idx = a.indexOf(tb.target);
      if (idx >= 0) a.splice(idx, 1);
      if (firstDeath < 0) firstDeath = time;
    }
  }

  const hpA = Math.max(0, a.reduce((s, u) => s + u.hp, 0));
  const hpB = Math.max(0, b.reduce((s, u) => s + u.hp, 0));
  const winner: 'a' | 'b' | 'draw' =
    a.length > 0 && b.length === 0 ? 'a' : b.length > 0 && a.length === 0 ? 'b' : 'draw';
  return {
    winner,
    time: Number.isFinite(time) ? round2(time) : -1,
    survivorsA: a.length,
    survivorsB: b.length,
    hpA: round2(hpA),
    hpB: round2(hpB),
    firstDeath: firstDeath >= 0 ? round2(firstDeath) : -1,
  };
}

/* ───────────────────────── 5. 基地攻城 / 防御审计 ───────────────────────── */

export interface SiegeRow {
  unitId: string;
  unitName: string;
  count: number;
  distance: number;
  /** 单发对基地伤害（0 = 无法破防） */
  damagePerShot: number;
  dps: number;
  /** 击毁基地所需秒数（-1 = 无法击毁） */
  timeToDestroyBase: number;
  /** 是否能在主炮塔射界（18 格）外造成伤害 */
  outrangesMainTurret: boolean;
}

export function buildSiegeTable(): SiegeRow[] {
  const ids = ['stock-car', 'stock-light', 'stock-medium', 'stock-heavy', 'meta-heavy-std-lc', 'meta-med-std-lc'];
  const distances = [0, 10, 13, 18, 20, 22, 25];
  const rows: SiegeRow[] = [];
  for (const id of ids) {
    const unit = loadUnit(id);
    for (const count of [1, 2, 3]) {
      for (const distance of distances) {
        let dps = 0;
        let dmgPerShotSum = 0;
        for (const w of unit.weaponSpecs) {
          const hit = evaluateWeaponAgainstBase(w, distance, BASE_SPEC);
          dps += hit.damage * weaponSustainedShotsPerSecond(w);
          dmgPerShotSum += hit.damage;
        }
        const totalDps = dps * count;
        rows.push({
          unitId: id,
          unitName: unit.metrics.name,
          count,
          distance,
          damagePerShot: round2(dmgPerShotSum),
          dps: round2(totalDps),
          timeToDestroyBase: totalDps > 1e-9 ? round2(BASE_SPEC.maxHp / totalDps) : -1,
          outrangesMainTurret: distance > BASE_TURRET_SPEC.engagementRange && dmgPerShotSum > 0,
        });
      }
    }
  }
  return rows;
}

export interface BaseDefenseAudit {
  mainTurret: {
    weapon: string;
    damage: number;
    penetration: number;
    cycleSeconds: number;
    fullPenDps: number;
    engagementRange: number;
    killTimeVsStock: Record<string, { damagePerShot: number; shots: number; timeToKill: number }>;
  };
  secondaryTurret: {
    weapon: string;
    fullPenDps: number;
    engagementRange: number;
    dpsVsStockAt0: Record<string, number>;
    dpsVsStockAt8: Record<string, number>;
  };
  siegeRanges: Record<string, number | null>;
}

export function buildBaseDefenseAudit(): BaseDefenseAudit {
  const stockIds = ['stock-car', 'stock-light', 'stock-medium', 'stock-heavy'];
  const killTimeVsStock: BaseDefenseAudit['mainTurret']['killTimeVsStock'] = {};
  const dpsVsStockAt0: Record<string, number> = {};
  const dpsVsStockAt8: Record<string, number> = {};
  for (const id of stockIds) {
    const u = loadUnit(id);
    const kill = evaluateKill(BASE_TURRET_SPEC.weapon, u.surv.hullDefense, {
      targetHp: u.surv.maxHullHp,
      distance: 0,
    });
    killTimeVsStock[id] = {
      damagePerShot: round2(evaluateHit(BASE_TURRET_SPEC.weapon, u.surv.hullDefense, { distance: 0 }).damage),
      shots: Number.isFinite(kill.shots) ? kill.shots : -1,
      timeToKill: Number.isFinite(kill.timeToKill) ? round2(kill.timeToKill) : -1,
    };
    const sec0 = evaluateHit(BASE_SECONDARY_TURRET_SPEC.weapon, u.surv.hullDefense, { distance: 0 });
    const sec8 = evaluateHit(BASE_SECONDARY_TURRET_SPEC.weapon, u.surv.hullDefense, { distance: 8 });
    dpsVsStockAt0[id] = round2(sec0.damage * weaponSustainedShotsPerSecond(BASE_SECONDARY_TURRET_SPEC.weapon));
    dpsVsStockAt8[id] = round2(sec8.damage * weaponSustainedShotsPerSecond(BASE_SECONDARY_TURRET_SPEC.weapon));
  }
  const siegeRanges: Record<string, number | null> = {};
  for (const kind of WEAPON_ORDER) {
    const r = baseSiegeRange(WEAPON_CATALOG[kind], BASE_SPEC);
    siegeRanges[kind] = r === null ? null : round2(r);
  }
  return {
    mainTurret: {
      weapon: BASE_TURRET_SPEC.weapon.name,
      damage: BASE_TURRET_SPEC.weapon.damage,
      penetration: BASE_TURRET_SPEC.weapon.penetration,
      cycleSeconds: round2(weaponCycleDuration(BASE_TURRET_SPEC.weapon)),
      fullPenDps: round2(BASE_TURRET_SPEC.weapon.damage / weaponCycleDuration(BASE_TURRET_SPEC.weapon)),
      engagementRange: BASE_TURRET_SPEC.engagementRange,
      killTimeVsStock,
    },
    secondaryTurret: {
      weapon: BASE_SECONDARY_TURRET_SPEC.weapon.name,
      fullPenDps: round2(
        BASE_SECONDARY_TURRET_SPEC.weapon.damage / weaponCycleDuration(BASE_SECONDARY_TURRET_SPEC.weapon),
      ),
      engagementRange: BASE_SECONDARY_TURRET_SPEC.engagementRange,
      dpsVsStockAt0,
      dpsVsStockAt8,
    },
    siegeRanges,
  };
}

/* ───────────────────────── 6. 漏洞构筑审计 ───────────────────────── */

export interface ExploitRow {
  id: string;
  name: string;
  compatible: boolean;
  issueCodes: string[];
  maxHp: number;
  frontDefense: number;
  totalWeight: number;
  maxSpeed: number;
  idealDps: number;
  ttkVsStockHeavyAt12: number;
  stockHeavyTtkVsItAt12: number;
  /** 1 辆漏洞车 vs 3 辆出厂重坦（12 格解析集火对决） */
  vs3StockHeavy: FocusDuelResult;
  /** 1 辆漏洞车 vs 3 辆出厂中坦（12 格解析集火对决） */
  vs3StockMedium: FocusDuelResult;
  notes: string;
}

export function buildExploitAudit(): ExploitRow[] {
  const ids = ['exploit-slope-med', 'exploit-slope-heavy200', 'exploit-lightweight-med', 'exploit-fastfire-med', 'exploit-overweight-car', 'exploit-overflow-car', 'exploit-god-heavy'];
  return ids.map((id) => {
    const u = loadUnit(id);
    const ttkA = timeToKill(u.weaponSpecs, loadUnit('stock-heavy').surv.maxHullHp, loadUnit('stock-heavy').surv.hullDefense, 12);
    const ttkB = timeToKill(loadUnit('stock-heavy').weaponSpecs, u.surv.maxHullHp, u.surv.hullDefense, 12);
    return {
      id,
      name: u.metrics.name,
      compatible: u.metrics.compatible,
      issueCodes: u.metrics.issueCodes,
      maxHp: u.metrics.maxHp,
      frontDefense: round2(u.metrics.frontDefense),
      totalWeight: round2(u.metrics.totalWeight),
      maxSpeed: round2(u.metrics.maxSpeed),
      idealDps: round2(u.metrics.idealDps),
      ttkVsStockHeavyAt12: Number.isFinite(ttkA.time) ? round2(ttkA.time) : -1,
      stockHeavyTtkVsItAt12: Number.isFinite(ttkB.time) ? round2(ttkB.time) : -1,
      vs3StockHeavy: focusDuel([id], ['stock-heavy', 'stock-heavy', 'stock-heavy'], 12),
      vs3StockMedium: focusDuel([id], ['stock-medium', 'stock-medium', 'stock-medium'], 12),
      notes: u.arch.notes,
    };
  });
}

/* ───────────────────────── 7. 生态位与合法挂载审计 ───────────────────────── */

export interface NicheRow {
  weapon: WeaponKind;
  weaponName: string;
  /** 对出厂四车在 0 距离的有效 DPS（0 表示完全打不穿） */
  dpsVsStock: Record<string, number>;
  /** 对 200mm+60° 重坦（DEF 720）的单发伤害 */
  damageVsSlopedHeavy: number;
  effectiveRange: number;
  fullDamageRange: number;
  maxFlightDistance: number;
  sustainedDpsIdeal: number;
  alpha: number;
}

export function buildNicheTable(): NicheRow[] {
  const stockIds = ['stock-car', 'stock-light', 'stock-medium', 'stock-heavy'];
  return WEAPON_ORDER.map((kind) => {
    const w = WEAPON_CATALOG[kind];
    const dpsVsStock: Record<string, number> = {};
    for (const id of stockIds) {
      const target = loadUnit(id);
      const hit = evaluateHit(w, target.surv.hullDefense, { distance: 0 });
      dpsVsStock[id] = round2(hit.damage * weaponSustainedShotsPerSecond(w));
    }
    const sloped = loadUnit('exploit-slope-heavy200');
    return {
      weapon: kind,
      weaponName: w.name,
      dpsVsStock,
      damageVsSlopedHeavy: round2(evaluateHit(w, sloped.surv.hullDefense, { distance: 0 }).damage),
      effectiveRange: w.effectiveRange,
      fullDamageRange: w.effectiveRange,
      maxFlightDistance: w.muzzleVelocity * w.maxFlightTime,
      sustainedDpsIdeal: round2(w.damage * weaponSustainedShotsPerSecond(w)),
      alpha: w.damage,
    };
  });
}

export interface LegalLoadoutRow {
  chassisId: string;
  chassisName: string;
  slotMaxMass: string;
  /** 各炮位可选武器（按质量上限） */
  legalWeaponsMain: WeaponKind[];
  legalWeaponsSub: WeaponKind[] | null;
  /** 合法构筑里解析最强（对出厂重坦 12 格最快击杀）的挂载 */
  bestVsStockHeavy: { weapons: WeaponKind[]; ttk: number; totalWeight: number; maxSpeed: number };
  /** 默认挂载的击杀耗时 */
  defaultTtkVsStockHeavy: number;
}

export function buildLegalLoadoutAudit(): LegalLoadoutRow[] {
  const profiles: Array<{ id: 'armored-car' | 'light-tank' | 'medium-tank' | 'heavy-tank'; name: string; mainMax: number; subMax: number | null; slotCount: number }> = [
    { id: 'armored-car', name: '装甲车', mainMax: 3.5, subMax: null, slotCount: 1 },
    { id: 'light-tank', name: '轻坦', mainMax: 7, subMax: null, slotCount: 1 },
    { id: 'medium-tank', name: '中坦', mainMax: 9, subMax: 4.5, slotCount: 2 },
    { id: 'heavy-tank', name: '重坦', mainMax: 16, subMax: 8, slotCount: 2 },
  ];
  const weaponMass = (k: WeaponKind) => 1 + WEAPON_CATALOG[k].mass;
  const target = loadUnit('stock-heavy');
  const rows: LegalLoadoutRow[] = [];

  for (const p of profiles) {
    const mainOptions = WEAPON_ORDER.filter((k) => weaponMass(k) <= p.mainMax);
    // 新对战规则：副炮位（小座圈）只允许机枪 / 轻炮
    const subOptions =
      p.subMax !== null
        ? WEAPON_ORDER.filter((k) => SECONDARY_SLOT_ALLOWED_WEAPONS.includes(k) && weaponMass(k) <= p.subMax!)
        : null;
    // 枚举全部合法挂载（含空炮位），找对 stock-heavy 12 格击杀最快者
    const combos: Array<Array<WeaponKind | null>> = [];
    if (p.slotCount === 1) {
      for (const m of mainOptions) combos.push([m]);
    } else {
      for (const m of mainOptions) {
        for (const s of [...(subOptions ?? []), null]) combos.push([m, s]);
      }
    }
    let best = { weapons: [] as WeaponKind[], ttk: Number.POSITIVE_INFINITY, totalWeight: 0, maxSpeed: 0 };
    for (const combo of combos) {
      const bp = createDefaultUnitBlueprint(p.id, `${p.name}审计`);
      bp.id = `audit-${p.id}-${combo.map((c) => c ?? 'empty').join('-')}`;
      bp.slots = combo.map((weaponId) => createSlotAssembly(weaponId));
      const assembled = assembleUnit(bp);
      if (!assembled.compatible) continue; // 仅统计新对战规则允许入场的合法构筑
      const specs = assembled.slots
        .filter((s) => s.installed && s.firepower)
        .map((s) => s.firepower!.weapon);
      const ttk = timeToKill(specs, target.surv.maxHullHp, target.surv.hullDefense, 12).time;
      if (ttk < best.ttk - 1e-9) {
        best = {
          weapons: combo.filter((c): c is WeaponKind => c !== null),
          ttk: Number.isFinite(ttk) ? round2(ttk) : -1,
          totalWeight: round2(assembled.summary.totalCombatWeight),
          maxSpeed: round2(assembled.summary.maxSpeed),
        };
      }
    }
    const defaultId = p.id === 'armored-car' ? 'stock-car' : p.id === 'light-tank' ? 'stock-light' : p.id === 'medium-tank' ? 'stock-medium' : 'stock-heavy';
    const defTtk = unitTtk(defaultId, 'stock-heavy', 12).time;
    rows.push({
      chassisId: p.id,
      chassisName: p.name,
      slotMaxMass: p.subMax !== null ? `${p.mainMax}t / ${p.subMax}t` : `${p.mainMax}t`,
      legalWeaponsMain: mainOptions,
      legalWeaponsSub: subOptions,
      bestVsStockHeavy: best,
      defaultTtkVsStockHeavy: Number.isFinite(defTtk) ? round2(defTtk) : -1,
    });
  }
  return rows;
}

/* ───────────────────────── 工具 ───────────────────────── */

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function runStaticAnalysis() {
  return {
    archetypes: ARCHETYPES.map((a) => computeMetrics(a)),
    chassisTable: buildChassisTable(),
    weaponMatrix: buildWeaponMatrix(),
    stockDuels: buildStockDuels(),
    nicheTable: buildNicheTable(),
    baseDefense: buildBaseDefenseAudit(),
    siegeTable: buildSiegeTable(),
    exploitAudit: buildExploitAudit(),
    legalLoadouts: buildLegalLoadoutAudit(),
  };
}
