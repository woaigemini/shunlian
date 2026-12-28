/**
 * 人机对战 · 机器人作战控制器
 *
 * 单套执行代码，通过 BotTacticDef 参数驱动不同作战程序：
 * - 目标选择：最近 / 残血 / 团队集火；坦克优先 / 基地优先；
 * - 走位：推进 / 直冲基地 / 守家 / 绕侧 / 控中场；绕圈规避；
 * - 驾驶：A* 寻路 + 可通行性探测 + 卡住倒车脱困（复用 BotPathGrid）；
 * - 瞄准：一阶提前量（按 AI 难度开关）+ 炮塔平台实际转速限制；
 * - 开火：射程 + 炮口角度双重判定；蓄力战术按平台蓄力状态机控制按住 / 松开。
 *
 * 纯逻辑、零 DOM；不复制任何武器 / 底盘数值，全部实时读取传入的运行时。
 */

import type { ChassisIntent } from '../../controlDebug/bindings';
import { angleDifference, clamp } from '../../controlDebug/vehicleSim';
import { isPassableAt, raycastBulletWallHit, type MapState, type Point, type WallOwnerSide } from '../../mapModel';
import type { BaseBattle } from '../../base';
import { evaluateWeaponAgainstBase } from '../../base';
import type { StarField, StarPickup } from '../starSystem';
import { maxFlightDistance } from '../../weapons/formulas';
import type { WeaponSpec } from '../../weapons/types';
import { BotPathGrid } from './path';
import {
  botDifficultyById,
  botTacticById,
  type BotDifficultyDef,
  type BotDifficultyId,
  type BotTacticDef,

} from './tactics';

/** 机器人看到的单位快照（每帧由 GameSim 传入，控制器不直接修改运行时） */
export interface BotUnitSnapshot {
  readonly key: string;
  readonly side: 'player' | 'enemy';
  readonly x: number;
  readonly y: number;
  readonly hullAngle: number;
  readonly hullV: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
}

export interface BotSelfSnapshot {
  readonly key: string;
  readonly side: 'player' | 'enemy';
  readonly x: number;
  readonly y: number;
  readonly hullAngle: number;
  readonly hullV: number;
  readonly pivot: Point;
  readonly hp: number;
  readonly maxHp: number;
  readonly alive: boolean;
  readonly turrets: readonly {
    readonly weapon: WeaponSpec | null;
    readonly chargeAmmo: number;
    readonly chargeCooldown: number;
    readonly chargeActive: boolean;
  }[];
}

export interface BotWorldSnapshot {
  readonly map: MapState;
  readonly baseBattle: BaseBattle;
  readonly stars: StarField;
  readonly simTime: number;
  readonly self: BotSelfSnapshot;
  readonly units: readonly BotUnitSnapshot[];
  /** 同方集火目标（由 GameSim 统一计算；null = 无） */
  readonly focusTargetKey: string | null;
  /** 己方出生点（基地停用时作为回防点） */
  readonly home: Point;
  /** 敌方基地核心中心（基地启用时） */
  readonly enemyBaseCenter: Point | null;
  /** 己方基地核心中心（基地启用时） */
  readonly ownBaseCenter: Point | null;
  /** 基地总攻阶段（过载） */
  readonly assaultPhase: boolean;
}

export interface BotDecision {
  readonly intent: ChassisIntent;
  readonly aimPoint: Point | null;
  readonly wantsFire: boolean;
  readonly wantsCharge: boolean;
  readonly wantsDetector: boolean;
}

const IDLE_INTENT: ChassisIntent = Object.freeze({ drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 });

export interface BotControllerOptions {
  /** 内置作战程序 ID 或本地导入的 custom- 程序 ID */
  readonly tactic: string;
  readonly difficulty: BotDifficultyId;
  /** 本队序号：0 = 队长（玩家是 0 号，AI 队友从 1 开始；敌方从 0 开始） */
  readonly teamIndex: number;
  /** 瞄准抖动相位种子：同一队不同单位使用不同相位，避免整齐划一地同角度偏移 */
  readonly seed?: number;
}

interface BotMoveState {
  path: Point[] | null;
  pathAnchor: Point | null;
  pathGoalKey: string;
  pathIndex: number;
  orbitDir: 1 | -1;
  checkTimer: number;
  checkPos: Point;
  stuckCount: number;
  reverseUntil: number;
  reverseTurn: number;
  siegeKey: string;
  siegePoint: Point | null;
}

export class BotController {
  /** 当前作战程序：神经学习控制器会在战斗中动态切换它 */
  tactic: BotTacticDef;
  readonly difficulty: BotDifficultyDef;
  readonly teamIndex: number;

  private grid: BotPathGrid | null = null;
  private gridMap: MapState | null = null;
  private move: BotMoveState;
  private lastTargetKey: string | null = null;
  private lastAimPoint: Point | null = null;
  private reactionTimer = 0;
  private readonly aimSeed: number;
  private acquiredTargetKey: string | null = null;
  private targetAcquiredAt = Number.NEGATIVE_INFINITY;

  constructor(options: BotControllerOptions) {
    this.tactic = botTacticById(options.tactic);
    this.difficulty = botDifficultyById(options.difficulty);
    this.teamIndex = options.teamIndex;
    this.aimSeed = options.seed ?? (options.teamIndex + 1) * 1.618;
    this.move = this.createMoveState();
  }

  /** 切换作战程序（神经网络 AI 用）：清空当前寻路缓存，下一帧按新战术重新规划 */
  setTactic(tactic: string): void {
    this.tactic = botTacticById(tactic);
    this.move = this.createMoveState();
  }

  /** 重置控制器内部状态（单位死亡 / 整局重置时调用） */
  reset(): void {
    this.move = this.createMoveState();
    this.lastTargetKey = null;
    this.lastAimPoint = null;
    this.reactionTimer = 0;
    this.acquiredTargetKey = null;
    this.targetAcquiredAt = Number.NEGATIVE_INFINITY;
    this.grid = null;
    this.gridMap = null;
  }

  private createMoveState(): BotMoveState {
    return {
      path: null,
      pathAnchor: null,
      pathGoalKey: '',
      pathIndex: 0,
      orbitDir: this.teamIndex % 2 === 0 ? 1 : -1,
      checkTimer: 0,
      checkPos: { x: 0, y: 0 },
      stuckCount: 0,
      reverseUntil: 0,
      reverseTurn: 1,
      siegeKey: '',
      siegePoint: null,
    };
  }

  update(dt: number, world: BotWorldSnapshot): BotDecision {
    const self = world.self;
    if (!self.alive) {
      return { intent: IDLE_INTENT, aimPoint: null, wantsFire: false, wantsCharge: false, wantsDetector: false };
    }

    const primary = this.primaryWeapon(self);
    const weapon = primary;
    const maxEngage = weapon ? weapon.effectiveRange * this.difficulty.fireRangeFactor + 1 : 0;
    const shellSpeed = weapon ? weapon.muzzleVelocity : 30;

    // ── 1. 目标选择 ──
    const candidates = world.units.filter(
      (unit) =>
        unit.alive &&
        unit.side !== self.side &&
        Math.hypot(unit.x - self.x, unit.y - self.y) <= maxEngage &&
        this.hasLOS(world.map, self.pivot, { x: unit.x, y: unit.y }, self.side),
    );
    const baseCandidate = this.baseCandidate(world, weapon, maxEngage);
    const preferBase = this.tactic.basePriority === 'first' || (world.assaultPhase && weapon !== null);

    this.reactionTimer = Math.max(0, this.reactionTimer - dt);
    if (this.reactionTimer <= 0) {
      this.reactionTimer = this.difficulty.reactionTime;
      this.lastTargetKey = this.pickTargetKey(world, candidates);
    }
    const target = candidates.find((unit) => unit.key === this.lastTargetKey) ?? null;

    let aimPoint: Point | null = null;
    let targetDist = Number.POSITIVE_INFINITY;
    let targetKey: string | null = null;
    let aimAtBase = false;
    if (preferBase && baseCandidate) {
      aimAtBase = true;
      aimPoint = baseCandidate;
      targetDist = Math.hypot(baseCandidate.x - self.x, baseCandidate.y - self.y);
    } else if (target) {
      targetKey = target.key;
      targetDist = Math.hypot(target.x - self.x, target.y - self.y);
      aimPoint = this.leadPoint(
        self.pivot,
        { x: target.x, y: target.y },
        { x: Math.cos(target.hullAngle) * target.hullV, y: Math.sin(target.hullAngle) * target.hullV },
        shellSpeed,
      );
    } else if (baseCandidate) {
      aimAtBase = true;
      aimPoint = baseCandidate;
      targetDist = Math.hypot(baseCandidate.x - self.x, baseCandidate.y - self.y);
    }
    // 难度瞄准抖动：围绕理想瞄准方向施加周期性小角度误差；低难度更容易打偏
    const activeTargetKey = aimAtBase ? 'base' : target?.key ?? null;
    if (activeTargetKey !== this.acquiredTargetKey) {
      this.acquiredTargetKey = activeTargetKey;
      this.targetAcquiredAt = world.simTime;
    }
    if (aimPoint) {
      aimPoint = this.applyAimError(self.pivot, aimPoint, world.simTime);
      this.lastAimPoint = aimPoint;
    } else {
      this.lastAimPoint = null;
    }

    // ── 2. 走位意图 ──
    const intent = this.planMove(dt, world, weapon, {
      target,
      targetKey,
      aimAtBase,
      baseCandidate,
      targetDist,
    });

    // ── 3. 开火 / 蓄力 / 探测器 ──
    const reactionReady =
      activeTargetKey !== null &&
      world.simTime - this.targetAcquiredAt >= this.difficulty.reactionTime;
    const wantsFire =
      reactionReady && !!aimPoint && targetDist <= (weapon ? maxFlightDistance(weapon) * 0.98 : 0);
    const wantsCharge =
      reactionReady &&
      this.tactic.charge === true &&
      !!aimPoint &&
      targetDist >= 7 &&
      (self.turrets.some((t) => t.chargeActive) ||
        self.turrets.some((t) => t.weapon && t.chargeAmmo > 0 && t.chargeCooldown <= 0.15));
    return {
      intent,
      aimPoint,
      wantsFire,
      wantsCharge,
      wantsDetector: true,
    };
  }

  /** 当前瞄准点（供 GameSim 做炮口角度判定） */
  get aimPoint(): Point | null {
    return this.lastAimPoint;
  }

  /**
   * 难度瞄准误差：绕炮塔枢轴旋转一个随时间缓慢摆动的角度。
   * 用两段不同频率的正弦叠加（确定性、无 Math.random），低难度抖动大，高难度几乎为 0。
   */
  private applyAimError(pivot: Point, aim: Point, time: number): Point {
    const amplitude = this.difficulty.aimErrorRad;
    if (amplitude <= 1e-6) return aim;
    const dx = aim.x - pivot.x;
    const dy = aim.y - pivot.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= 1e-6) return aim;
    const jitter =
      amplitude *
      (0.62 * Math.sin(time * 1.73 + this.aimSeed) + 0.38 * Math.sin(time * 3.17 + this.aimSeed * 2.41));
    const angle = Math.atan2(dy, dx) + jitter;
    return { x: pivot.x + Math.cos(angle) * dist, y: pivot.y + Math.sin(angle) * dist };
  }

  private primaryWeapon(self: BotSelfSnapshot): WeaponSpec | null {
    for (const turret of self.turrets) {
      if (turret.weapon) return turret.weapon;
    }
    return null;
  }

  private pickTargetKey(world: BotWorldSnapshot, candidates: readonly BotUnitSnapshot[]): string | null {
    if (candidates.length === 0) return null;
    if (this.tactic.focusFire && world.focusTargetKey) {
      const hit = candidates.find((unit) => unit.key === world.focusTargetKey);
      if (hit) return hit.key;
    }
    if (this.tactic.targetPriority === 'lowest-hp') {
      return candidates.reduce((best, unit) =>
        unit.hp < best.hp - 1e-6 || (Math.abs(unit.hp - best.hp) <= 1e-6 && this.dist(world, unit) < this.dist(world, best))
          ? unit
          : best,
      ).key;
    }
    return candidates.reduce((best, unit) => (this.dist(world, unit) < this.dist(world, best) ? unit : best)).key;
  }

  private dist(world: BotWorldSnapshot, unit: BotUnitSnapshot): number {
    return Math.hypot(unit.x - world.self.x, unit.y - world.self.y);
  }

  private baseCandidate(world: BotWorldSnapshot, weapon: WeaponSpec | null, maxEngage: number): Point | null {
    if (!weapon || !world.enemyBaseCenter) return null;
    const base = world.baseBattle.bases[world.self.side === 'player' ? 'enemy' : 'player'];
    if (!base.alive) return null;
    const d = Math.hypot(world.enemyBaseCenter.x - world.self.x, world.enemyBaseCenter.y - world.self.y);
    if (d > maxEngage + 2) return null;
    if (!this.hasLOS(world.map, world.self.pivot, world.enemyBaseCenter, world.self.side)) return null;
    const damage = evaluateWeaponAgainstBase(
      weapon,
      d,
      world.baseBattle.spec,
      world.baseBattle.inAssaultPhase,
    ).damage;
    return damage > 0 ? world.enemyBaseCenter : null;
  }

  private hasLOS(map: MapState, from: Point, to: Point, side: WallOwnerSide): boolean {
    return raycastBulletWallHit(map, from.x, from.y, to.x, to.y, side) === null;
  }

  /** 直线走位是否安全：与寻路同一口径，含河流 / 岩浆等致命地形。 */
  private isWalkableLine(world: BotWorldSnapshot, from: Point, to: Point): boolean {
    const side = world.self.side;
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    const steps = Math.max(1, Math.ceil(d / 0.5));
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      if (!isPassableAt(world.map, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, 0.85, side)) {
        return false;
      }
    }
    return true;
  }

  /** 找到目标点附近最近的可通行点（避免把河心 / 墙内当作移动目标）。 */
  private nearestWalkable(world: BotWorldSnapshot, goal: Point): Point {
    if (isPassableAt(world.map, goal.x, goal.y, 0.85, world.self.side)) return goal;
    for (let radius = 1; radius <= 40; radius += 1) {
      const steps = Math.max(16, radius * 6);
      for (let i = 0; i < steps; i += 1) {
        const a = (i / steps) * Math.PI * 2;
        const x = goal.x + Math.cos(a) * radius;
        const y = goal.y + Math.sin(a) * radius;
        if (isPassableAt(world.map, x, y, 0.85, world.self.side)) return { x, y };
      }
    }
    return { x: world.map.width / 2, y: world.map.height / 2 };
  }

  private leadPoint(pivot: Point, target: Point, velocity: Point, speed: number): Point {
    if (!this.difficulty.leadTargets || speed <= 1e-6) return target;
    let t = Math.hypot(target.x - pivot.x, target.y - pivot.y) / speed;
    let ax = target.x + velocity.x * t;
    let ay = target.y + velocity.y * t;
    t = Math.hypot(ax - pivot.x, ay - pivot.y) / speed;
    ax = target.x + velocity.x * t;
    ay = target.y + velocity.y * t;
    return { x: ax, y: ay };
  }

  private planMove(
    dt: number,
    world: BotWorldSnapshot,
    weapon: WeaponSpec | null,
    ctx: {
      target: BotUnitSnapshot | null;
      targetKey: string | null;
      aimAtBase: boolean;
      baseCandidate: Point | null;
      targetDist: number;
    },
  ): ChassisIntent {
    const self = world.self;
    const desiredRange = weapon ? clamp(weapon.effectiveRange * this.tactic.engageRangeFactor, 5, 18) : 10;
    const home = this.tactic.movement === 'defend' ? world.home : world.ownBaseCenter ?? world.home;
    const distHome = Math.hypot(self.x - home.x, self.y - home.y);
    const siegeGoal = this.siegePoint(world, weapon);

    if (this.tactic.movement === 'defend') {
      if (distHome > (this.tactic.defendRadius ?? 10)) return this.followPath(world, home, dt);
      if (ctx.target) {
        const bearing = Math.atan2(ctx.target.y - self.y, ctx.target.x - self.x);
        if (ctx.targetDist <= desiredRange + 3) {
          if (!this.isWalkableLine(world, self, { x: ctx.target.x, y: ctx.target.y })) {
            return this.followPath(world, { x: ctx.target.x, y: ctx.target.y }, dt);
          }
          if (ctx.targetDist < desiredRange * 0.55) return this.steerToward(world, bearing + Math.PI, dt);
          if (this.tactic.orbit) return this.steerToward(world, bearing + (this.move.orbitDir * Math.PI) / 2, dt);
        }
      }
      return IDLE_INTENT;
    }

    if (ctx.aimAtBase && ctx.baseCandidate) {
      const d = ctx.targetDist;
      const bearing = Math.atan2(ctx.baseCandidate.y - self.y, ctx.baseCandidate.x - self.x);
      if (d > desiredRange + 3) return this.followPath(world, siegeGoal ?? ctx.baseCandidate, dt);
      if (!this.isWalkableLine(world, self, ctx.baseCandidate)) {
        return this.followPath(world, siegeGoal ?? ctx.baseCandidate, dt);
      }
      if (d < desiredRange - 3) return this.steerToward(world, bearing + Math.PI, dt);
      return this.tactic.orbit ? this.steerToward(world, bearing + (this.move.orbitDir * Math.PI) / 2, dt) : IDLE_INTENT;
    }

    if (ctx.target) {
      const bearing = Math.atan2(ctx.target.y - self.y, ctx.target.x - self.x);
      const d = ctx.targetDist;
      // 目标虽然在射程 / 视野内，但直线隔着河流或不可通行地形时必须走 A*，否则会直冲下水
      if (!this.isWalkableLine(world, self, { x: ctx.target.x, y: ctx.target.y })) {
        return this.followPath(world, { x: ctx.target.x, y: ctx.target.y }, dt);
      }
      if ((this.tactic.movement === 'rush-base' || world.assaultPhase) && world.enemyBaseCenter) {
        return this.followPath(world, siegeGoal ?? world.enemyBaseCenter, dt);
      }
      if (this.tactic.movement === 'flank' && siegeGoal) {
        const farFromFlank = Math.hypot(siegeGoal.x - self.x, siegeGoal.y - self.y) > 6;
        if (farFromFlank && ctx.targetDist > 16) return this.followPath(world, siegeGoal, dt);
        if (d > desiredRange + 2.5) return this.steerToward(world, bearing, dt);
        if (d < desiredRange * 0.55) return this.steerToward(world, bearing + Math.PI, dt);
        return this.tactic.orbit ? this.steerToward(world, bearing + (this.move.orbitDir * Math.PI) / 2, dt) : IDLE_INTENT;
      }
      if (d > desiredRange + 2.5) return this.steerToward(world, bearing, dt);
      if (d < desiredRange * 0.55) return this.steerToward(world, bearing + Math.PI, dt);
      return this.tactic.orbit ? this.steerToward(world, bearing + (this.move.orbitDir * Math.PI) / 2, dt) : IDLE_INTENT;
    }

    // ── 无可见目标（守家分支已在上方提前返回） ──
    const starGoal = this.nearestStar(world);
    if (starGoal) return this.followPath(world, { x: starGoal.x, y: starGoal.y }, dt);
    if (this.tactic.movement === 'hold-mid') {
      const mid = this.nearestWalkable(world, { x: world.map.width / 2, y: world.map.height / 2 });
      if (Math.hypot(mid.x - self.x, mid.y - self.y) > 5) return this.followPath(world, mid, dt);
      const bearing = world.enemyBaseCenter
        ? Math.atan2(world.enemyBaseCenter.y - self.y, world.enemyBaseCenter.x - self.x)
        : 0;
      return this.tactic.orbit ? this.steerToward(world, bearing + (this.move.orbitDir * Math.PI) / 2, dt) : IDLE_INTENT;
    }
    if (world.enemyBaseCenter && siegeGoal) {
      // 距离目标基地很远时先向基地方向推进；路上发现敌人会自动切换目标
      return this.followPath(world, siegeGoal, dt);
    }
    // 无基地竞技场：主动逼近最近的敌方单位（而不是停在看不到人的地图中心）
    let nearest: BotUnitSnapshot | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const unit of world.units) {
      if (!unit.alive || unit.side === self.side) continue;
      const d = Math.hypot(unit.x - self.x, unit.y - self.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = unit;
      }
    }
    return this.followPath(
      world,
      nearest
        ? { x: nearest.x, y: nearest.y }
        : this.nearestWalkable(world, { x: world.map.width / 2, y: world.map.height / 2 }),
      dt,
    );
  }

  /** 最近的己方半场星：开局 90s 内主动抢（星阶战术全队抢），之后只顺路捡 8 格内 */
  private nearestStar(world: BotWorldSnapshot): StarPickup | null {
    const self = world.self;
    let best: StarPickup | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const pickup of world.stars.activePickups) {
      const ownHalf =
        self.side === 'player' ? pickup.x <= world.map.width / 2 : pickup.x >= world.map.width / 2;
      if (!ownHalf) continue;
      const d = Math.hypot(pickup.x - self.x, pickup.y - self.y);
      if (d < bestDist) {
        bestDist = d;
        best = pickup;
      }
    }
    if (!best) return null;
    const chaseRadius = this.tactic.starFocus || this.teamIndex === 0 ? 30 : 10;
    const timeWindow = world.simTime < 90 || this.tactic.starFocus;
    return bestDist <= chaseRadius && timeWindow ? best : null;
  }

  /** 攻城站位：敌方基地正面扇形内找「能直视核心」且尽量在主炮塔 18 格射界外的位置 */
  private siegePoint(world: BotWorldSnapshot, weapon: WeaponSpec | null): Point | null {
    const center = world.enemyBaseCenter;
    if (!center) return null;
    const key = `${weapon?.id ?? 'none'}:${this.tactic.movement}`;
    if (this.move.siegeKey === key && this.move.siegePoint) return this.move.siegePoint;
    const ownCenter = world.ownBaseCenter ?? world.home;
    const baseDir = Math.atan2(ownCenter.y - center.y, ownCenter.x - center.x);
    const desiredR = weapon?.id === 'standard-cannon' ? 16 : weapon?.id === 'heavy-cannon' ? 11 : 12;
    let best: { p: Point; score: number } | null = null;
    for (const r of [desiredR, desiredR + 2, desiredR - 2, 15, 13, 10]) {
      for (let deg = -75; deg <= 75; deg += 10) {
        const a = baseDir + (deg * Math.PI) / 180;
        const p = { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
        if (!this.hasLOS(world.map, p, center, world.self.side)) continue;
        const terrain = isPointUsable(world.map, p, world.self.side);
        if (!terrain) continue;
        const score = -(Math.abs(deg) * 0.1) - Math.abs(r - desiredR) * 2 + (Math.abs(deg) > 25 ? 8 : 0);
        if (!best || score > best.score) best = { p, score };
      }
    }
    const result = best?.p ?? {
      x: center.x + Math.cos(baseDir) * desiredR,
      y: center.y + Math.sin(baseDir) * desiredR,
    };
    this.move.siegeKey = key;
    this.move.siegePoint = result;
    return result;
  }

  private steerToward(world: BotWorldSnapshot, desiredHeading: number, dt: number): ChassisIntent {
    const self = world.self;
    if (world.simTime < this.move.reverseUntil) {
      return { drive: -1, turn: this.move.reverseTurn, leftTrack: 0, rightTrack: 0 };
    }
    this.move.checkTimer += dt;
    if (this.move.checkTimer >= 0.7) {
      const moved = Math.hypot(self.x - this.move.checkPos.x, self.y - this.move.checkPos.y);
      this.move.checkPos = { x: self.x, y: self.y };
      this.move.checkTimer = 0;
      if (moved < 0.18) {
        this.move.stuckCount += 1;
        this.move.orbitDir = this.move.orbitDir === 1 ? -1 : 1;
        this.move.reverseUntil = world.simTime + 0.6;
        this.move.reverseTurn = this.move.stuckCount % 2 === 0 ? 1 : -1;
        return { drive: -1, turn: this.move.reverseTurn, leftTrack: 0, rightTrack: 0 };
      }
      this.move.stuckCount = 0;
    }

    let safeHeading = desiredHeading;
    // 速度越快看得越远：高速时只盯 2 格会在转弯弧线上冲进河里
    const lookAhead = clamp(2.2 + Math.abs(self.hullV) * 0.18, 2.2, 4.2);
    const offsets = [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.3, -2.3, Math.PI];
    let safe = false;
    for (const off of offsets) {
      const h = desiredHeading + off;
      const nx = self.x + Math.cos(h) * lookAhead;
      const ny = self.y + Math.sin(h) * lookAhead;
      if (isPointUsable(world.map, { x: nx, y: ny }, self.side)) {
        safeHeading = h;
        safe = true;
        break;
      }
    }
    if (!safe) return { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };
    const diff = angleDifference(safeHeading, self.hullAngle);
    const abs = Math.abs(diff);
    const drive = abs > 1.15 ? 0.15 : abs > 0.55 ? 0.6 : 1;
    return { drive, turn: clamp(diff * 2.2, -1, 1), leftTrack: 0, rightTrack: 0 };
  }

  private followPath(world: BotWorldSnapshot, goal: Point, dt: number): ChassisIntent {
    const self = world.self;
    if (!this.grid || this.gridMap !== world.map) {
      this.grid = new BotPathGrid(world.map, world.self.side);
      this.gridMap = world.map;
    }
    const drifted =
      this.move.pathAnchor !== null && Math.hypot(self.x - this.move.pathAnchor.x, self.y - this.move.pathAnchor.y) > 25;
    const goalKey = `${Math.round(goal.x / 6)},${Math.round(goal.y / 6)}`;
    if (!this.move.path || this.move.pathIndex >= this.move.path.length || drifted || this.move.pathGoalKey !== goalKey) {
      this.move.path = this.grid.findPath({ x: self.x, y: self.y }, goal);
      this.move.pathAnchor = { x: self.x, y: self.y };
      this.move.pathGoalKey = goalKey;
      this.move.pathIndex = 1;
    }
    const path = this.move.path;
    let wp = path[this.move.pathIndex] ?? goal;
    let d = Math.hypot(wp.x - self.x, wp.y - self.y);
    while (d < 1.8 && this.move.pathIndex < path.length - 1) {
      this.move.pathIndex += 1;
      wp = path[this.move.pathIndex]!;
      d = Math.hypot(wp.x - self.x, wp.y - self.y);
    }
    return this.steerToward(world, Math.atan2(wp.y - self.y, wp.x - self.x), dt);
  }
}

/** 地图可通行 + 不含致命地形（供走位探测；基地核心由车体碰撞兜底） */
function isPointUsable(map: MapState, p: Point, side: WallOwnerSide): boolean {
  return isPassableAt(map, p.x, p.y, 0.85, side);
}