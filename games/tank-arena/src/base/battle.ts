/**
 * 基地战斗状态：双方基地耐久、多座防御炮塔步进、城墙体落地、出生 / 复活许可、几何与胜负判定
 *
 * 【规则】
 * - 每方 1 座基地，耐久 = BASE_SPEC.maxHp，防御 = BASE_SPEC.defense；
 * - 每方 3 座防御炮塔（主炮塔 16 格 + 两座速射副炮塔 11 格，见 BASE_TURRET_LAYOUT），各自独立回转 / 锁定 / 开火；
 * - 基地外围由逐图选型的城墙体围合（见 walls.ts），城墙体并入 this.map.walls 参与碰撞 / 视线 / 弹道；
 * - 坦克出生 / 复活点 = 本方基地前方停机坪（基地存活且对局未结束时才允许重生）；
 * - 基地受击沿用武器域 evaluateHit（穿深、距离衰减、未击穿门槛与打坦克 / 打墙完全一致）；
 * - 任意一方基地 HP 归零：该方基地被毁、全部炮塔停火、不再允许重生，对局立即结束，另一方获胜；
 *   对局结束后后续伤害与炮塔开火一律忽略。
 * - 【总攻阶段（过载）】对局进行到 assaultPhaseTime（默认 BASE_ASSAULT_PHASE_TIME = 150s）后：
 *   双方基地全部炮塔停机、重型火炮攻城等效防御再折算 0.5；基地核心按累计基地伤害差调速熔毁——
 *   伤害领先方 1.0% maxHp/s、落后方 1.5% maxHp/s、累计伤害完全相同则双方各 1.25% maxHp/s；
 *   同一帧内双方基地同时熔毁时，累计承受基地伤害较少（= 对敌方基地造成伤害更多）的一方获胜；
 *   若累计伤害也完全相同，则调用可选的「剩余战力」第二判定（tieBreakStrength，返回双方战力分数），
 *   分数更高者获胜；未提供回调或双方分数相同则判平局（isOver = true，winner = null）。
 * - 若地图出生点贴边 / 贴墙导致基地或城墙体无法完整落地（validateBasePlacements / validateBaseWalls 报错），
 *   基地系统自动停用（active = false）：不追加城墙体、不索敌开火、核心不阻挡坦克与炮弹，原对战流程照常运行。
 *
 * 【模块边界】
 * - 纯逻辑，无 DOM / Canvas / Audio；不 import 整合版（src/game/）；
 * - 整合层可直接使用 this.map 作为含基地城墙体的有效地图（碰撞 / 弹道 / 渲染统一口径），
 *   并按以下顺序接入：resolveShellHit（炮弹命中基地核心）→ applyWeaponHit（结算伤害与胜负）；
 *   step（推进双方全部炮塔，产出 BaseTurretShot 交给既有弹道系统）；getSpawn / canRespawn（重生）。
 */

import { segmentCircleT, type MapState, type Point } from '../mapModel';
import { evaluateHit } from '../weapons/formulas';
import type { WeaponSpec } from '../weapons/types';
import { createBaseTurretState, stepBaseTurret } from './defense';
import { resolveBasePlacements, validateBasePlacements } from './placement';
import {
  BASE_ASSAULT_PHASE_TIME,
  BASE_SECONDARY_TURRET_SPEC,
  BASE_SPEC,
  BASE_SIDES,
  BASE_TURRET_LAYOUT,
  BASE_TURRET_SPEC,
  baseInAssaultPhase,
  baseOverloadMeltPerSec,
  baseOverloadMeltRatesFor,
  evaluateWeaponAgainstBase,
  otherBaseSide,
} from './spec';
import type {
  BaseCollisionResult,
  BaseDamageOutcome,
  BasePlacement,
  BasePlacements,
  BaseRuntimeState,
  BaseShellHit,
  BaseSide,
  BaseSpec,
  BaseTurretHit,
  BaseTurretHitOutcome,
  BaseTurretShot,
  BaseTurretSpec,
  BaseTurretTarget,
  BaseWeaponHitOutcome,
} from './types';
import { validateBaseWalls, withBaseWalls } from './walls';

/** 创建单方基地运行时状态（满耐久、全部炮塔处于初始朝向、按弹匣容量补满弹药并满耐久） */
export function createBaseRuntime(
  side: BaseSide,
  spec: BaseSpec = BASE_SPEC,
  initialTurretAngles: readonly number[] = [0],
  turretMagazines?: readonly number[],
  turretMaxHps?: readonly number[],
): BaseRuntimeState {
  const maxHp = Math.max(0, Number.isFinite(spec.maxHp) ? spec.maxHp : 0);
  return {
    side,
    hp: maxHp,
    maxHp,
    alive: maxHp > 0,
    destroyedAt: null,
    turrets: initialTurretAngles.map((angle, index) =>
      createBaseTurretState(index, angle, turretMagazines?.[index] ?? 1, turretMaxHps?.[index] ?? 1),
    ),
  };
}

/** 炮弹线段与基地核心圆的首次相交参数 t ∈ [0,1]；不相交返回 null */
export function segmentBaseCoreT(
  placement: BasePlacement,
  coreRadius: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number | null {
  return segmentCircleT(ax, ay, bx, by, placement.center.x, placement.center.y, coreRadius);
}

/**
 * 把圆形坦克车体从基地核心圆柱中沿径向推出（基地核心是实体障碍，平台与炮塔不阻挡）。
 * 车体中心恰好落在核心圆心时，沿「核心 → 停机坪」方向推出，保证结果确定。
 */
export function resolveHullAgainstBaseCore(
  placement: BasePlacement,
  coreRadius: number,
  x: number,
  y: number,
  hullRadius: number,
): BaseCollisionResult {
  const dx = x - placement.center.x;
  const dy = y - placement.center.y;
  const d = Math.hypot(dx, dy);
  const minDist = coreRadius + hullRadius;
  if (d >= minDist) {
    return { x, y, hit: false, pushX: 0, pushY: 0, side: null };
  }

  let nx: number;
  let ny: number;
  if (d < 1e-9) {
    const sx = placement.spawn.x - placement.center.x;
    const sy = placement.spawn.y - placement.center.y;
    const sl = Math.hypot(sx, sy) || 1;
    nx = sx / sl;
    ny = sy / sl;
  } else {
    nx = dx / d;
    ny = dy / d;
  }
  const push = minDist - d;
  return {
    x: placement.center.x + nx * minDist,
    y: placement.center.y + ny * minDist,
    hit: true,
    pushX: nx * push,
    pushY: ny * push,
    side: placement.side,
  };
}

export interface BaseBattleOptions {
  map: MapState;
  /** 可覆盖基地规格（默认 BASE_SPEC） */
  spec?: BaseSpec;
  /** 可覆盖双方选址（默认由地图出生点推导） */
  placements?: BasePlacements;
  /** 可覆盖主炮塔规格（默认 BASE_TURRET_SPEC） */
  turretSpec?: BaseTurretSpec;
  /** 可覆盖副炮塔规格（默认 BASE_SECONDARY_TURRET_SPEC） */
  secondaryTurretSpec?: BaseTurretSpec;
  /** 显式指定基地系统是否启用；缺省按选址与城墙体校验结果自动判定 */
  active?: boolean;
  /** 总攻阶段（过载）开始时刻（秒）；缺省 BASE_ASSAULT_PHASE_TIME = 150 */
  assaultPhaseTime?: number;
  /**
   * 同帧双毁且累计基地伤害完全相同时的「剩余战力」第二判定：
   * 返回指定阵营的剩余战力分数（如存活坦克 HP 总和），分数更高的一方获胜；
   * 未提供或双方分数完全相同则维持平局。
   */
  tieBreakStrength?: (side: BaseSide) => number;
}

/** 单局基地战斗状态（双方基地 + 多座防御炮塔 + 城墙体 + 胜负） */
export class BaseBattle {
  /** 原始地图（不含基地城墙体） */
  readonly sourceMap: MapState;
  /** 有效地图：基地启用时 = 原地图 + 双方基地城墙体；否则 = 原地图 */
  readonly map: MapState;
  readonly spec: BaseSpec;
  /** 各炮塔序号对应的规格（主炮塔 + 副炮塔） */
  readonly turretSpecs: readonly BaseTurretSpec[];
  readonly placements: BasePlacements;
  readonly bases: Record<BaseSide, BaseRuntimeState>;
  /** 基地系统是否启用（选址与城墙体均通过校验时为 true） */
  readonly active: boolean;
  /** 总攻阶段（过载）开始时刻（秒） */
  readonly assaultPhaseTime: number;
  private readonly tieBreakStrength?: (side: BaseSide) => number;
  simTime = 0;
  private winnerSide: BaseSide | null = null;
  private over = false;
  /** 双方基地累计承受的（非熔毁）伤害：同帧双毁时用于判定谁先打穿对方 */
  private readonly damageTaken: Record<BaseSide, number> = { player: 0, enemy: 0 };

  constructor(options: BaseBattleOptions) {
    this.sourceMap = options.map;
    this.spec = options.spec ?? BASE_SPEC;
    this.assaultPhaseTime = options.assaultPhaseTime ?? BASE_ASSAULT_PHASE_TIME;
    this.tieBreakStrength = options.tieBreakStrength;
    this.placements = options.placements ?? resolveBasePlacements(this.sourceMap, this.spec);

    const placementIssues = validateBasePlacements(this.sourceMap, this.placements, this.spec);
    const wallIssues = validateBaseWalls(this.sourceMap, this.placements);
    this.active = options.active ?? (placementIssues.length === 0 && wallIssues.length === 0);
    this.map = this.active ? withBaseWalls(this.sourceMap, this.placements) : this.sourceMap;

    this.turretSpecs = BASE_TURRET_LAYOUT.map((mount) =>
      mount.role === 'main'
        ? (options.turretSpec ?? BASE_TURRET_SPEC)
        : (options.secondaryTurretSpec ?? BASE_SECONDARY_TURRET_SPEC),
    );

    const makeRuntime = (side: BaseSide): BaseRuntimeState => {
      const mounts = this.placements[side].turrets;
      return createBaseRuntime(
        side,
        this.spec,
        mounts.map((t) => t.initialAngle),
        mounts.map((t) => this.turretSpecOf(t.index).weapon.magazineSize),
        mounts.map((t) => this.turretSpecOf(t.index).maxHp),
      );
    };
    this.bases = { player: makeRuntime('player'), enemy: makeRuntime('enemy') };
  }

  /** 胜者：某方基地被毁后为其对手；对局未结束或基地系统停用时为 null */
  get winner(): BaseSide | null {
    return this.winnerSide;
  }

  /** 对局是否已结束（任意一方或双方基地被击毁） */
  get isOver(): boolean {
    return this.over;
  }

  /** 当前是否处于总攻阶段（基地过载：炮塔停机 + 防御折算 + 核心熔毁） */
  get inAssaultPhase(): boolean {
    return this.active && baseInAssaultPhase(this.simTime, this.assaultPhaseTime);
  }

  /** 重置整局：双方基地满耐久、全部炮塔复位、清空胜负与时钟 */
  reset(): void {
    this.simTime = 0;
    this.winnerSide = null;
    this.over = false;
    this.damageTaken.player = 0;
    this.damageTaken.enemy = 0;
    for (const side of BASE_SIDES) {
      const mounts = this.placements[side].turrets;
      const next = createBaseRuntime(
        side,
        this.spec,
        mounts.map((t) => t.initialAngle),
        mounts.map((t) => this.turretSpecOf(t.index).weapon.magazineSize),
        mounts.map((t) => this.turretSpecOf(t.index).maxHp),
      );
      const base = this.bases[side];
      base.hp = next.hp;
      base.alive = next.alive;
      base.destroyedAt = null;
      base.turrets.length = 0;
      base.turrets.push(...next.turrets);
    }
  }

  /** 出生 / 复活点：基地前方停机坪（沿用地图原有出生点）与出生朝向 */
  getSpawn(side: BaseSide): {
    x: number;
    y: number;
    faceAngle: number;
    baseCenter: { x: number; y: number };
  } {
    const p = this.placements[side];
    return {
      x: p.spawn.x,
      y: p.spawn.y,
      faceAngle: p.spawnFaceAngle,
      baseCenter: { x: p.center.x, y: p.center.y },
    };
  }

  /** 是否允许该方重生：对局未结束且本方基地存活（基地系统停用时按原规则允许重生） */
  canRespawn(side: BaseSide): boolean {
    if (!this.active) return true;
    return !this.isOver && this.bases[side].alive;
  }

  /** 对指定基地施加已经结算过的纯伤害（用于殉爆等非武器直击伤害），返回扣血与胜负结果 */
  applyDamage(targetSide: BaseSide, rawDamage: number): BaseDamageOutcome {
    const base = this.bases[targetSide];
    const hpBefore = base.hp;

    if (!this.active || this.isOver || !base.alive || base.hp <= 0) {
      return {
        side: targetSide,
        hpBefore,
        hpAfter: base.hp,
        damageTaken: 0,
        destroyedNow: false,
        winner: this.winnerSide,
      };
    }

    const dmg = Math.max(0, Number.isFinite(rawDamage) ? rawDamage : 0);
    const hpAfter = Math.max(0, hpBefore - dmg);
    const damageTaken = hpBefore - hpAfter;
    base.hp = hpAfter;
    this.damageTaken[targetSide] += damageTaken;

    let destroyedNow = false;
    if (hpAfter <= 0) {
      this.markBaseDestroyed(targetSide);
      this.winnerSide = otherBaseSide(targetSide);
      this.over = true;
      destroyedNow = true;
    }

    return {
      side: targetSide,
      hpBefore,
      hpAfter: base.hp,
      damageTaken,
      destroyedNow,
      winner: this.winnerSide,
    };
  }

  /** 标记某方基地被毁：HP 归零、存活标记关闭、炮塔停火并记录毁坏时刻 */
  private markBaseDestroyed(side: BaseSide): void {
    const base = this.bases[side];
    base.hp = 0;
    base.alive = false;
    base.destroyedAt = this.simTime;
    for (const turret of base.turrets) {
      turret.targetId = null;
      turret.acquireLeft = 0;
    }
  }

  /**
   * 总攻阶段基地核心熔毁（按累计基地伤害差调速）：
   * - 对敌方基地造成伤害更多（自身承伤更少）的领先方按 maxHp × 1.0%/s 熔毁，落后方按 1.5%/s 熔毁；
   * - 累计伤害完全相同时双方按 maxHp × 1.25%/s 同步熔毁；
   * - 单方归零 → 另一方获胜；同帧双方同时归零 → 累计承受伤害较少（对敌方基地造成伤害更多）的一方获胜，
   *   累计伤害也相同才判平局（over = true，winner 保持 null）。
   */
  private stepOverloadMelt(d: number): void {
    const rates = baseOverloadMeltRatesFor(this.damageTaken);
    const aliveSides = BASE_SIDES.filter((side) => this.bases[side].alive);
    if (aliveSides.length === 0) return;
    const nextHp = aliveSides.map((side) =>
      Math.max(0, this.bases[side].hp - baseOverloadMeltPerSec(this.spec, rates[side]) * d),
    );
    aliveSides.forEach((side, i) => {
      this.bases[side].hp = nextHp[i]!;
    });
    const dead = aliveSides.filter((_, i) => nextHp[i]! <= 0);
    if (dead.length === 0) return;
    for (const side of dead) this.markBaseDestroyed(side);
    this.over = true;
    if (dead.length === aliveSides.length) {
      // 同帧双方基地同时熔毁：按累计承受伤害判定（受击更少 = 打对方更狠的一方胜）
      if (this.damageTaken.enemy > this.damageTaken.player + 1e-9) this.winnerSide = 'player';
      else if (this.damageTaken.player > this.damageTaken.enemy + 1e-9) this.winnerSide = 'enemy';
      else this.winnerSide = this.resolveTieBreakWinner();
    } else {
      this.winnerSide = otherBaseSide(dead[0]!);
    }
  }

  /** 累计基地伤害完全相同时的第二判定：比较双方剩余战力分数；分数相同或缺失判平局 */
  private resolveTieBreakWinner(): BaseSide | null {
    if (!this.tieBreakStrength) return null;
    const player = this.tieBreakStrength('player');
    const enemy = this.tieBreakStrength('enemy');
    if (!Number.isFinite(player) || !Number.isFinite(enemy)) return null;
    if (player > enemy + 1e-9) return 'player';
    if (enemy > player + 1e-9) return 'enemy';
    return null;
  }

  /** 用一把武器（纯数值规格）在指定直线距离命中指定基地：按基地 DEF 走 evaluateHit 后扣血（总攻阶段享过载折算） */
  applyWeaponHit(
    targetSide: BaseSide,
    weapon: WeaponSpec,
    distance = 0,
  ): BaseWeaponHitOutcome {
    const hit = evaluateWeaponAgainstBase(weapon, distance, this.spec, this.inAssaultPhase);
    const outcome = this.applyDamage(targetSide, hit.damage);
    return { ...outcome, hit };
  }

  /**
   * 判断一条炮弹线段是否命中敌方基地某座存活炮塔（炮塔命中圆见 BaseTurretSpec.hitRadius）。
   * 只检测开火方的敌方基地；基地已毁、炮塔已被击毁或基地系统停用时返回 null。
   */
  resolveTurretHit(
    ownerSide: BaseSide,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): BaseTurretHit | null {
    if (!this.active || this.isOver) return null;
    const targetSide = otherBaseSide(ownerSide);
    const base = this.bases[targetSide];
    if (!base.alive) return null;
    const mounts = this.placements[targetSide].turrets;
    let best: BaseTurretHit | null = null;
    for (const state of base.turrets) {
      if (!state.alive) continue;
      const mount = mounts[state.index];
      if (!mount) continue;
      const spec = this.turretSpecOf(state.index);
      const t = segmentCircleT(ax, ay, bx, by, mount.position.x, mount.position.y, spec.hitRadius);
      if (t === null) continue;
      if (best === null || t < best.t) {
        best = {
          side: targetSide,
          turretIndex: state.index,
          t,
          x: ax + (bx - ax) * t,
          y: ay + (by - ay) * t,
        };
      }
    }
    return best;
  }

  /** 查找敌方基地中架设在指定圆形塔墙中心上的存活炮塔（供整合层判定“炮弹打中塔顶炮塔”） */
  turretOnTower(
    ownerSide: BaseSide,
    x: number,
    y: number,
  ): { side: BaseSide; turretIndex: number; mount: Point; spec: BaseTurretSpec } | null {
    if (!this.active || this.isOver) return null;
    const targetSide = otherBaseSide(ownerSide);
    const base = this.bases[targetSide];
    if (!base.alive) return null;
    for (const state of base.turrets) {
      if (!state.alive) continue;
      const mount = this.placements[targetSide].turrets[state.index];
      if (!mount) continue;
      if (Math.hypot(mount.position.x - x, mount.position.y - y) < 1e-6) {
        return {
          side: targetSide,
          turretIndex: state.index,
          mount: mount.position,
          spec: this.turretSpecOf(state.index),
        };
      }
    }
    return null;
  }

  /** 用一把武器命中某座基地炮塔：按炮塔 DEF 走 evaluateHit 扣耐久；归零即击毁并停火 */
  applyTurretHit(
    side: BaseSide,
    turretIndex: number,
    weapon: WeaponSpec,
    distance = 0,
  ): BaseTurretHitOutcome {
    const spec = this.turretSpecOf(turretIndex);
    const hit = evaluateHit(weapon, spec.defense, { distance });
    const state = this.bases[side].turrets[turretIndex];
    const hpBefore = state?.hp ?? 0;

    if (!this.active || this.isOver || !state || !state.alive || !this.bases[side].alive) {
      return {
        side,
        turretIndex,
        hpBefore,
        hpAfter: hpBefore,
        damageTaken: 0,
        destroyedNow: false,
        hit,
      };
    }

    const dmg = Math.max(0, Number.isFinite(hit.damage) ? hit.damage : 0);
    const hpAfter = Math.max(0, hpBefore - dmg);
    const damageTaken = hpBefore - hpAfter;
    state.hp = hpAfter;

    let destroyedNow = false;
    if (hpAfter <= 0) {
      state.hp = 0;
      state.alive = false;
      state.destroyedAt = this.simTime;
      state.targetId = null;
      state.acquireLeft = 0;
      destroyedNow = true;
    }

    return { side, turretIndex, hpBefore, hpAfter: state.hp, damageTaken, destroyedNow, hit };
  }

  /**
   * 判断一条炮弹线段（上一帧位置 → 本帧位置）是否命中敌方基地核心。
   * 只检测开火方的敌方基地（友军炮弹不会误伤自家基地）；基地已毁或基地系统停用时不拦截。
   */
  resolveShellHit(
    ownerSide: BaseSide,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ): BaseShellHit | null {
    if (!this.active) return null;
    const targetSide = otherBaseSide(ownerSide);
    if (!this.bases[targetSide].alive) return null;
    const t = segmentBaseCoreT(this.placements[targetSide], this.spec.coreRadius, ax, ay, bx, by);
    if (t === null) return null;
    return {
      side: targetSide,
      t,
      x: ax + (bx - ax) * t,
      y: ay + (by - ay) * t,
    };
  }

  /** 把坦克车体从存活基地核心中推出（整合层在车体碰撞阶段调用） */
  resolveHull(x: number, y: number, hullRadius: number): BaseCollisionResult {
    if (!this.active) return { x, y, hit: false, pushX: 0, pushY: 0, side: null };
    let px = x;
    let py = y;
    let hit = false;
    let pushX = 0;
    let pushY = 0;
    let side: BaseSide | null = null;
    for (const key of BASE_SIDES) {
      if (!this.bases[key].alive) continue;
      const res = resolveHullAgainstBaseCore(this.placements[key], this.spec.coreRadius, px, py, hullRadius);
      if (!res.hit) continue;
      px = res.x;
      py = res.y;
      pushX += res.pushX;
      pushY += res.pushY;
      hit = true;
      side = res.side;
    }
    return { x: px, y: py, hit, pushX, pushY, side };
  }

  /** 某方某座炮塔的防御范围中心（世界坐标） */
  turretPositionOf(side: BaseSide, turretIndex: number): Point {
    const mounts = this.placements[side].turrets;
    return (mounts[turretIndex] ?? mounts[0] ?? { position: this.placements[side].center }).position;
  }

  /** 某座炮塔的规格（按炮塔序号取，越界回退主炮塔） */
  turretSpecOf(turretIndex: number): BaseTurretSpec {
    return this.turretSpecs[turretIndex] ?? this.turretSpecs[0]!;
  }

  /**
   * 推进双方基地全部防御炮塔（dt 上限 0.1s 与整合版一致），返回本帧开火产生的炮弹列表。
   * 基地系统停用、对局已结束或基地被毁时不再开火；targets 为场上坦克投影（含双方存活状态）。
   */
  step(
    dt: number,
    targets: readonly BaseTurretTarget[],
    rng: () => number = Math.random,
  ): BaseTurretShot[] {
    const d = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (d <= 0) return [];
    this.simTime += d;
    const shots: BaseTurretShot[] = [];
    if (!this.active || this.isOver) return shots;

    // 总攻阶段：防御炮塔全部停机，改为双方基地核心熔毁
    if (this.inAssaultPhase) {
      this.stepOverloadMelt(d);
      return shots;
    }

    for (const side of BASE_SIDES) {
      const base = this.bases[side];
      if (!base.alive) continue;
      const mounts = this.placements[side].turrets;
      for (const state of base.turrets) {
        if (!state.alive) continue;
        const mount = mounts[state.index] ?? mounts[0];
        if (!mount) continue;
        const spec = this.turretSpecOf(state.index);
        const shot = stepBaseTurret(
          state,
          side,
          mount.position,
          spec,
          this.map,
          d,
          targets,
          rng,
        );
        if (shot) shots.push(shot);
      }
    }
    return shots;
  }
}
