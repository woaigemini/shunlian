/**
 * 整合版（最初版）战斗模拟：地图 × 底盘 × 炮塔 × 武器 × 操控 × 生存 × 基地
 *
 * 纯逻辑、零 DOM / Canvas / Audio 依赖，可在 Node 中直接测试。
 * 所有数值一律来自既有下层模块（assembleUnit / vehicleSim / survival / weapons formulas / mapModel / base），
 * 本文件只负责把它们串成一局“玩家 vs 敌方坦克 + 双方基地”的最小闭环：
 * - 基地：src/base 的 BaseBattle 提供双方基地耐久、一主两副 3 座防御炮塔、逐图城墙体瓮城与胜负判定；
 * - 基地有效地图 = 原地图 + 基地城墙体（this.map），车体碰撞、炮弹弹道、瞄准辅助与渲染统一使用；
 *   基地城墙体带 ownerSide 阵营标记：不阻挡己方坦克 / 炮弹 / 瞄准吸附，只阻挡敌方；
 * - 玩家 / 敌方炮弹可经城门直射敌方基地核心；基地炮塔炮弹并入同一条弹道管线（撞墙销毁、命中坦克扣血）；
 * - 任意一方基地 HP 归零：立即判对方胜利并冻结战场（不再推进、不再造成伤害），R 重置后重开。
 */

import {
  BORDER_THICKNESS,
  isLethalAtPoint,
  raycastBulletWallDistance,
  raycastBulletWallHit,
  segmentCircleT,
  wallBlocksSide,
  wallSignedDistance,
  type MapState,
  type MapWall,
  type Point,
  type WallOwnerSide,
} from '../mapModel';
import { getChassisModel, type ChassisModel } from '../chassis/chassisModel';
import { getChassisSlotCount, getTurretSlotPlacement } from '../chassis/mount';
import type { ChassisProfileId } from '../chassis/mobility';
import {
  angleDifference,
  createVehicleSimState,
  degToRad,
  stepVehicle,
  wrapAngle,
  type HullDynamics,
  type TurretSlotDynamics,
  type TurretSimState,
  type VehicleSimState,
} from '../controlDebug/vehicleSim';
import type { ChassisIntent } from '../controlDebug/bindings';
import {
  applyDamageToHull,
  applyWeaponHitToHull,
  assembleUnit,
  computeUnitSurvival,
  createHullLifeState,
  repairHull,
  resolveCoreExplosion,
  type AssembledUnit,
  type HullLifeState,
  type UnitBlueprint,
  type UnitSurvivalStats,
} from '../unit';
import { WeaponFireFeedback, type WeaponFireVisualState } from '../weapons/fireFeedback';
import { evaluateHit, maxFlightDistance } from '../weapons/formulas';
import { WEAPON_MODELS } from '../weapons/weaponModel';
import type { WeaponKind, WeaponSpec } from '../weapons/types';
import type { ResolvedTurretSpecifics } from '../turret/spec';
import {
  applyTurretAimAssist,
  convergeSecondaryWeaponAngle,
  DEFAULT_SECONDARY_WEAPON_CONVERGE,
  DEFAULT_TURRET_AIM_ASSIST,
  type TurretAimAssistResult,
} from '../turret/aimAssist';
import {
  applyWeaponHitToDetector,
  createDetectorState,
  isDetectorOperational,
  stepDetector,
  type DetectorFrame,
  type DetectorKind,
  type DetectorPlatform,
  type DetectorSpec,
  type DetectorState,
  type DetectorTarget,
} from '../turret/detector';
import { resolveDetectorSpec } from '../turret/detectorSpec';
import {
  BASE_SIDES,
  BaseBattle,
  buildBaseWalls,
  otherBaseSide,
  type BaseSide,
  type BaseTurretTarget,
} from '../base';
import { getWallSpec } from '../mapTerrain';

/* ───────────────────────── 常量 ───────────────────────── */

/** 车体碰撞半径（格），与地图模块安全净空口径一致 */
export const HULL_RADIUS = 0.78;
/** 炮弹命中坦克的判定半径（格） */
export const HIT_RADIUS = 0.85;
/** 履带轨距（格）：与按键操控调试台默认值一致 */
export const TRACK_GAUGE = 1.5;
/** 阵亡后自动重生延迟（秒） */
export const RESPAWN_DELAY = 4;
/** 两车最小间距（格），防止重叠 */
const TANK_MIN_DISTANCE = 1.6;

/** 各底盘车长（格）：与操控调试台保持同一尺度 */
export const HULL_LENGTH_GRIDS: Readonly<Record<ChassisProfileId, number>> = {
  'armored-car': 2.4,
  'light-tank': 2.55,
  'medium-tank': 2.85,
  'heavy-tank': 3.15,
};

const ZERO_INTENT: ChassisIntent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

/* ───────────────────────── 运行时类型 ───────────────────────── */

export type TankKey = 'player' | 'enemy';

export interface TurretRuntime {
  slotIndex: number;
  weaponId: WeaponKind | null;
  /** 已合并槽位火控覆盖的有效武器规格；空炮塔座为 null */
  weapon: WeaponSpec | null;
  /** 炮塔规格（供音效/展示），空炮塔座也有质量与转向规格 */
  turretSpec: ResolvedTurretSpecifics | null;
  /** 接口尺寸倍率（主 1 / 副 0.72） */
  sizeScale: number;
  /** 炮塔枢轴在车体局部坐标（母版单位，+X 车头）——平台初始转角（0）时安装座的位置 */
  localX: number;
  localY: number;
  /** 是否为超出原生炮位、不在共用转动平台上的违规超位炮塔 */
  overflow: boolean;
  ammo: number;
  cooldown: number;
  reloadLeft: number;
  feedback: WeaponFireFeedback | null;
  fireState: WeaponFireVisualState | null;
}

export interface DetectorRuntime {
  kind: DetectorKind;
  /** 补齐默认值后的标准探测器规格（src/turret/detector.ts） */
  spec: DetectorSpec;
  /** 运行时状态：独立耐久 HP / 扫掠相位 / 航迹等（可被炮弹打掉） */
  state: DetectorState;
  /** 最近一帧探测结果（接触 + 光束 / 圆波形态），供渲染与读数使用 */
  frame: DetectorFrame | null;
}

export interface TankRuntime {
  key: TankKey;
  blueprint: UnitBlueprint;
  assembled: AssembledUnit;
  survival: UnitSurvivalStats;
  life: HullLifeState;
  model: ChassisModel;
  hullLenGrids: number;
  /** 1 母版单位对应多少格 */
  cellsPerMaster: number;
  /** 轮/履带等效滚动半径（母版单位），用于驱动贴图滚动相位 */
  motionRadiusMaster: number;
  /** 累计滚动位移（格，带符号） */
  motionPhase: number;
  armorLevel: 0 | 1 | 2;
  turrets: TurretRuntime[];
  /** 炮台转盘探测器（红外 / 雷达二选一；未装为 null） */
  detector: DetectorRuntime | null;
  alive: boolean;
  respawnAt: number;
}

export interface ShellState {
  ownerKey: TankKey;
  slotIndex: number;
  /** 若由基地防御炮塔发射：记录炮塔序号（0 主炮塔，1.. 副炮塔）；坦克炮弹为 undefined */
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

export interface GameStats {
  shots: number;
  hits: number;
  wallHits: number;
  damageDealt: number;
  kills: number;
  deaths: number;
  enemyShots: number;
  enemyHits: number;
  enemyDamage: number;
}

export type SimEvent =
  | { type: 'shot'; owner: TankKey; slotIndex: number; weaponId: WeaponKind; x: number; y: number; angle: number }
  | { type: 'reloadStart'; owner: TankKey; slotIndex: number; weaponId: WeaponKind; reloadTime: number }
  | {
      type: 'hitWall';
      x: number;
      y: number;
      weaponId: WeaponKind;
      /** 命中墙体 id；命中地图外边界时为 null */
      wallId: string | null;
      wallName: string;
      damage: number;
      penetrated: boolean;
      blocked: boolean;
      /** 命中后墙体剩余 HP；边界为 -1 */
      hpAfter: number;
      destroyed: boolean;
      /** 炮弹入射方向单位向量（受击碎片 / 弹痕朝向用） */
      dirX: number;
      dirY: number;
    }
  | { type: 'wallDestroyed'; wallId: string; wallName: string; x: number; y: number; dirX: number; dirY: number }
  | {
      type: 'hitTurret';
      target: BaseSide;
      turretIndex: number;
      x: number;
      y: number;
      damage: number;
      penetrated: boolean;
      blocked: boolean;
      hpAfter: number;
      destroyedNow: boolean;
    }
  | {
      type: 'hitTank';
      target: TankKey;
      x: number;
      y: number;
      damage: number;
      penetrated: boolean;
      blocked: boolean;
      hpAfter: number;
    }
  | { type: 'explode'; owner: TankKey; x: number; y: number; radius: number; coreEnergy: number }
  | { type: 'blastHit'; target: TankKey; x: number; y: number; damage: number; hpAfter: number }
  | {
      type: 'hitDetector';
      target: TankKey;
      kind: DetectorKind;
      x: number;
      y: number;
      damage: number;
      penetrated: boolean;
      blocked: boolean;
      hpAfter: number;
      destroyed: boolean;
    }
  | { type: 'detectorDestroyed'; target: TankKey; kind: DetectorKind; x: number; y: number }
  | { type: 'respawn'; owner: TankKey; x: number; y: number }
  | { type: 'lethal'; owner: TankKey; x: number; y: number }
  | { type: 'baseShot'; owner: BaseSide; turretIndex: number; x: number; y: number; angle: number }
  | {
      type: 'hitBase';
      target: BaseSide;
      x: number;
      y: number;
      damage: number;
      penetrated: boolean;
      blocked: boolean;
      hpAfter: number;
      destroyedNow: boolean;
    }
  | { type: 'baseDestroyed'; side: BaseSide; x: number; y: number }
  /** 总攻阶段开始（基地过载：防御炮塔停机 + 核心熔毁） */
  | { type: 'baseOverload' }
  /** 对局结束：winner = null 表示双方基地同帧熔毁的平局 */
  | { type: 'victory'; winner: BaseSide | null };

export interface StepInput {
  dt: number;
  /** 玩家底盘控制意图（由按键解析得到） */
  chassisIntent: ChassisIntent;
  /** 玩家鼠标瞄准点（世界格坐标）；null 表示鼠标不在画布内（炮塔制动保持） */
  mouseAim: { x: number; y: number } | null;
  /** 玩家是否扣住扳机 */
  fireHeld: boolean;
  /** 敌方是否还击（单机 AI 模式使用；enemyControlled 为 true 时忽略） */
  enemyFire?: boolean;
  /** 玩家是否按住探测器操作键（操控方案 detector，默认 F）：按下去才探测，松开 / 到点进入冷却 */
  detectorHeld?: boolean;
  /** 敌方是否按住探测器按键（敌方 AI 预留；缺省不按） */
  enemyDetectorHeld?: boolean;
  /** 联机模式：敌方由远程玩家控制（关闭本地 AI 自动瞄准与自动还击） */
  enemyControlled?: boolean;
  /** 联机模式：远程玩家的底盘控制意图 */
  enemyChassisIntent?: ChassisIntent;
  /** 联机模式：远程玩家的鼠标瞄准点（世界格坐标） */
  enemyMouseAim?: { x: number; y: number } | null;
  /** 联机模式：远程玩家是否扣住扳机 */
  enemyFireHeld?: boolean;
}

/** 单段墙体的可破坏运行时状态（全部 7 种墙体均可破坏，按墙体类型读取 HP / DEF；hp 归零即从有效地图移除） */
export interface WallRuntimeState {
  readonly id: string;
  readonly wallId: number;
  readonly name: string;
  readonly destructible: boolean;
  readonly maxHp: number;
  readonly defense: number;
  hp: number;
  alive: boolean;
}

export interface GameSimOptions {
  map: MapState;
  playerBlueprint: UnitBlueprint;
  enemyBlueprint: UnitBlueprint;
  /** 可选：显式启用 / 停用基地系统；缺省按基地选址与城墙体校验结果自动判定 */
  baseEnabled?: boolean;
  /**
   * 确定性模式：关闭武器随机散布（含基地炮塔），供 P2P 输入锁步联机使用。
   * 双方使用同一份代码、同一固定步长和同一输入帧时，模拟结果保持一致。
   */
  deterministic?: boolean;
  /** 自定义随机源（返回 [0,1)）；确定性模式缺省为零散布 */
  rng?: () => number;
}

/* ───────────────────────── 单位运行时构建 ───────────────────────── */

function armorLevelOf(thicknessMm: number): 0 | 1 | 2 {
  if (thicknessMm >= 100) return 2;
  if (thicknessMm >= 50) return 1;
  return 0;
}

export function createTankRuntime(key: TankKey, blueprint: UnitBlueprint): TankRuntime {
  const assembled = assembleUnit(blueprint);
  // 对战入口硬校验：不合规蓝图（违规挂载 / 沙盒自由滑条改动）一律拒绝进入战斗
  if (!assembled.compatible) {
    const reasons = assembled.issues
      .filter((issue) => issue.level === 'error')
      .map((issue) => issue.message)
      .join('；');
    throw new Error(`蓝图不合规，禁止进入战斗：${reasons || '存在未明确的违规项'}`);
  }
  const profile = assembled.blueprint.profile;
  const model = getChassisModel(profile);
  const nativeCount = getChassisSlotCount(profile);
  const hullLenGrids = HULL_LENGTH_GRIDS[profile];
  const cellsPerMaster = hullLenGrids / model.size.length;
  const motionRadiusMaster =
    model.wheels.length > 0
      ? model.wheels[0].length / 2
      : (model.tracks[0]?.width ?? 20) * 0.33;

  const turrets: TurretRuntime[] = [];
  for (const slot of assembled.slots) {
    if (!slot.installed) continue;
    const placement = getTurretSlotPlacement(slot.index, nativeCount, model.size.length, model.size.width);
    const weapon = slot.firepower?.weapon ?? null;
    const feedback = weapon
      ? new WeaponFireFeedback(weapon.id, {
          fireInterval: weapon.fireInterval,
          reloadTime: weapon.reloadTime,
          magazineSize: weapon.magazineSize,
        })
      : null;
    turrets.push({
      slotIndex: slot.index,
      weaponId: weapon?.id ?? null,
      weapon,
      turretSpec: slot.turretSpec,
      sizeScale: placement.sizeScale,
      localX: placement.x,
      localY: placement.y,
      overflow: placement.overflow,
      ammo: weapon ? weapon.magazineSize : 0,
      cooldown: 0,
      reloadLeft: 0,
      feedback,
      fireState: feedback ? feedback.update(0) : null,
    });
  }

  const survival = computeUnitSurvival(assembled);
  let detector: DetectorRuntime | null = null;
  if (assembled.blueprint.detector) {
    const spec = resolveDetectorSpec(assembled.blueprint.detector);
    detector = { kind: spec.kind, spec, state: createDetectorState(spec), frame: null };
  }
  return {
    key,
    blueprint: assembled.blueprint,
    assembled,
    survival,
    life: createHullLifeState(survival.maxHullHp),
    model,
    hullLenGrids,
    cellsPerMaster,
    motionRadiusMaster,
    motionPhase: 0,
    armorLevel: armorLevelOf(assembled.blueprint.armorThickness),
    turrets,
    detector,
    alive: true,
    respawnAt: 0,
  };
}

export function hullDynamicsOf(tank: TankRuntime): HullDynamics {
  const u = tank.assembled;
  const s = u.summary;
  return {
    maxSpeed: s.maxSpeed,
    maxReverseSpeed: s.maxSpeed * 0.65,
    launchAcceleration: s.launchAcceleration,
    maxTurnSpeed: s.maxTurnSpeed,
    maxTurnAcceleration: s.maxTurnAcceleration,
    hullAccelerationAt: (v) => u.hullAccelerationAt(v),
    hullTurnAccelerationAt: (w) => u.hullTurnAccelerationAt(w),
  };
}

/** 全部炮塔共用的转动平台动力学：所有已装炮塔合并为一个平台方向机，共用一个平台转角 */
export function platformDynamicsOf(tank: TankRuntime): TurretSlotDynamics {
  const p = tank.assembled.platform;
  return {
    index: tank.turrets[0]?.slotIndex ?? 0,
    maxTurnSpeed: p.maxTurnSpeed,
    maxTurnAcceleration: p.maxTurnAcceleration,
    turnAccelerationAt: (w: number) => p.turnAccelerationAt(w),
  };
}

export function innerBoundsOf(map: MapState): { minX: number; maxX: number; minY: number; maxY: number } {
  return {
    minX: BORDER_THICKNESS,
    maxX: map.width - BORDER_THICKNESS,
    minY: BORDER_THICKNESS,
    maxY: map.height - BORDER_THICKNESS,
  };
}

/**
 * 炮塔枢轴世界坐标（格）。
 * 炮塔安装座固定在共用转动平台上：平台相对车体转过（平台世界朝向 − 车体航向）后，
 * 安装座绕平台回转中心一起公转；全部炮塔共用同一个平台转角。
 */
export function turretPivotWorld(
  tank: TankRuntime,
  sim: VehicleSimState,
  slotIndex: number,
): { x: number; y: number } {
  const turret = tank.turrets.find((t) => t.slotIndex === slotIndex);
  if (!turret) return { x: sim.x, y: sim.y };
  let localX = turret.localX;
  let localY = turret.localY;
  if (!turret.overflow) {
    const pf = tank.model.platform;
    const platformAngle = sim.turrets[0]?.angle ?? sim.hullAngle;
    const rel = platformAngle - sim.hullAngle;
    const dx = turret.localX - pf.x;
    const dy = turret.localY - pf.y;
    const cr = Math.cos(rel);
    const sr = Math.sin(rel);
    localX = pf.x + dx * cr - dy * sr;
    localY = pf.y + dx * sr + dy * cr;
  }
  const lx = localX * tank.cellsPerMaster;
  const ly = localY * tank.cellsPerMaster;
  const c = Math.cos(sim.hullAngle);
  const s = Math.sin(sim.hullAngle);
  return { x: sim.x + lx * c - ly * s, y: sim.y + lx * s + ly * c };
}

/** 把单位重置到指定出生点与朝向（满血、满弹、清空反馈） */
export function resetTankState(
  tank: TankRuntime,
  sim: VehicleSimState,
  spawn: Point,
  faceAngle: number,
): void {
  repairHull(tank.life);
  tank.alive = true;
  tank.respawnAt = 0;
  tank.motionPhase = 0;
  sim.x = spawn.x;
  sim.y = spawn.y;
  sim.hullAngle = wrapAngle(faceAngle);
  sim.hullV = 0;
  sim.hullOmega = 0;
  sim.leftTrackV = 0;
  sim.rightTrackV = 0;
  sim.distanceTraveled = 0;
  for (const turret of tank.turrets) {
    const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex);
    if (ts) {
      ts.angle = wrapAngle(faceAngle);
      ts.omega = 0;
      ts.lastTargetAngle = undefined;
      ts.targetRate = 0;
    }
    turret.ammo = turret.weapon ? turret.weapon.magazineSize : 0;
    turret.cooldown = 0;
    turret.reloadLeft = 0;
    turret.feedback?.reset();
    if (turret.feedback) turret.fireState = turret.feedback.update(0);
  }
  if (tank.detector) {
    tank.detector.state = createDetectorState(tank.detector.spec);
    tank.detector.frame = null;
  }
}

/* ───────────────────────── 地图碰撞 ───────────────────────── */

function wallCenter(wall: MapWall): { x: number; y: number } {
  if (wall.shape === 'circle') return { x: wall.x, y: wall.y };
  if (wall.shape === 'capsule') return { x: (wall.x1 + wall.x2) / 2, y: (wall.y1 + wall.y2) / 2 };
  return { x: wall.x + wall.w / 2, y: wall.y + wall.h / 2 };
}

/**
 * 把圆形车体从地图所有连续墙体中推出（胶囊 / 圆 / 旋转圆角矩形通吃）。
 * 利用 wallSignedDistance 的数值梯度沿法线推出，迭代 3 轮处理墙角多墙挤压。
 * 传入 forSide（车体所属阵营）时忽略该阵营自己的专属墙（ownerSide === forSide 的基地城墙不挡己方）。
 */
export function resolveHullAgainstMap(
  map: MapState,
  x: number,
  y: number,
  radius: number,
  forSide?: WallOwnerSide,
): { x: number; y: number; hit: boolean; pushX: number; pushY: number } {
  let px = x;
  let py = y;
  let hit = false;
  let pushX = 0;
  let pushY = 0;
  const eps = 0.01;

  for (let pass = 0; pass < 3; pass += 1) {
    for (const wall of map.walls) {
      if (!wallBlocksSide(wall, forSide)) continue;
      const d = wallSignedDistance(wall, px, py);
      if (d >= radius) continue;
      hit = true;

      let gx = (wallSignedDistance(wall, px + eps, py) - wallSignedDistance(wall, px - eps, py)) / (2 * eps);
      let gy = (wallSignedDistance(wall, px, py + eps) - wallSignedDistance(wall, px, py - eps)) / (2 * eps);
      const gl = Math.hypot(gx, gy);
      if (gl < 1e-6) {
        // 圆心正好落在墙体中心：沿远离墙心方向推出
        const c = wallCenter(wall);
        const dx = px - c.x;
        const dy = py - c.y;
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

/* ───────────────────────── 战斗模拟 ───────────────────────── */

function createEmptyStats(): GameStats {
  return {
    shots: 0,
    hits: 0,
    wallHits: 0,
    damageDealt: 0,
    kills: 0,
    deaths: 0,
    enemyShots: 0,
    enemyHits: 0,
    enemyDamage: 0,
  };
}

export class GameSim {
  /**
   * 有效地图：基地系统启用时 = 原地图 + 双方基地城墙体（碰撞 / 视线 / 弹道 / 渲染统一口径）；
   * 基地停用时 = 原地图。
   */
  readonly map: MapState;
  /** 基地战斗状态：双方基地耐久、3 座防御炮塔、城墙体、出生 / 复活与胜负 */
  readonly baseBattle: BaseBattle;
  /** 全图墙体可破坏状态（key = wall.id）：按墙体类型拥有独立 HP / DEF，归零后从 this.map.walls 移除 */
  readonly wallStates: Map<string, WallRuntimeState> = new Map();
  player: TankRuntime;
  enemy: TankRuntime;
  playerSim: VehicleSimState;
  enemySim: VehicleSimState;
  shells: ShellState[] = [];
  simTime = 0;
  stats: GameStats = createEmptyStats();

  private events: SimEvent[] = [];
  /** 总攻阶段提示事件是否已派发（reset 时清零） */
  private baseOverloadAnnounced = false;
  private playerHullDyn: HullDynamics;
  /** 全部炮塔共用的转动平台动力学（合并玩家所有已装炮塔） */
  private playerPlatformDyn: TurretSlotDynamics;
  private enemyHullDyn: HullDynamics;
  /** 全部炮塔共用的转动平台动力学（合并敌方所有已装炮塔） */
  private enemyPlatformDyn: TurretSlotDynamics;
  private readonly playerSpawn: Point;
  private readonly enemySpawn: Point;
  private readonly playerFace: number;
  private readonly enemyFace: number;
  /** 确定性联机模式：禁用随机散布 */
  private readonly deterministic: boolean;
  /** 随机源：开火散布与基地炮塔散布共用 */
  private readonly rng: () => number;
  /** 玩家主武器当前瞄准点（微自动吸附后的点，也是副武器微微靠拢的基准）；无鼠标瞄准时为 null */
  private playerAimPoint: Point | null = null;
  /** 敌方主武器当前瞄准点（玩家车体中心）；玩家阵亡时为 null */
  private enemyAimPoint: Point | null = null;

  constructor(options: GameSimOptions) {
    this.deterministic = options.deterministic === true;
    this.rng = options.rng ?? (this.deterministic ? () => 0.5 : Math.random);
    this.baseBattle = new BaseBattle({
      map: options.map,
      ...(options.baseEnabled !== undefined ? { active: options.baseEnabled } : {}),
      // 同帧双毁且基地伤害完全相同时的第二判定：剩余坦克血量更高的一方获胜
      tieBreakStrength: (side) => {
        const tank = side === 'player' ? this.player : this.enemy;
        if (!tank || !tank.alive || tank.life.coreDestroyed) return 0;
        return Math.max(0, tank.life.hp);
      },
    });
    this.map = this.baseBattle.map;
    this.initWallStates();
    const pSpawn = this.baseBattle.getSpawn('player');
    const eSpawn = this.baseBattle.getSpawn('enemy');
    this.playerSpawn = { x: pSpawn.x, y: pSpawn.y };
    this.enemySpawn = { x: eSpawn.x, y: eSpawn.y };
    this.playerFace = pSpawn.faceAngle;
    this.enemyFace = eSpawn.faceAngle;

    this.player = createTankRuntime('player', options.playerBlueprint);
    this.enemy = createTankRuntime('enemy', options.enemyBlueprint);
    this.playerSim = createVehicleSimState(
      this.playerSpawn.x,
      this.playerSpawn.y,
      this.player.turrets.map((t) => t.slotIndex),
    );
    this.enemySim = createVehicleSimState(
      this.enemySpawn.x,
      this.enemySpawn.y,
      this.enemy.turrets.map((t) => t.slotIndex),
    );
    resetTankState(this.player, this.playerSim, this.playerSpawn, this.playerFace);
    resetTankState(this.enemy, this.enemySim, this.enemySpawn, this.enemyFace);
    this.playerHullDyn = hullDynamicsOf(this.player);
    this.playerPlatformDyn = platformDynamicsOf(this.player);
    this.enemyHullDyn = hullDynamicsOf(this.enemy);
    this.enemyPlatformDyn = platformDynamicsOf(this.enemy);
  }

  /** 玩家单位重新组装（换底盘 / 换武器）：回到出生点满状态 */
  setPlayerBlueprint(blueprint: UnitBlueprint): void {
    this.player = createTankRuntime('player', blueprint);
    this.playerSim = createVehicleSimState(
      this.playerSpawn.x,
      this.playerSpawn.y,
      this.player.turrets.map((t) => t.slotIndex),
    );
    resetTankState(this.player, this.playerSim, this.playerSpawn, this.playerFace);
    this.playerHullDyn = hullDynamicsOf(this.player);
    this.playerPlatformDyn = platformDynamicsOf(this.player);
    this.playerAimPoint = null;
  }

  /** 按当前有效地图墙体初始化可破坏状态（地图墙体 + 基地城墙体） */
  private initWallStates(): void {
    this.wallStates.clear();
    for (const wall of this.map.walls) {
      const spec = getWallSpec(wall.wallId);
      const destructible = spec?.destructible ?? false;
      this.wallStates.set(wall.id, {
        id: wall.id,
        wallId: wall.wallId,
        name: spec?.name ?? '墙体',
        destructible,
        maxHp: destructible && spec ? spec.hp : Number.POSITIVE_INFINITY,
        defense: spec?.defense ?? 0,
        hp: destructible && spec ? spec.hp : Number.POSITIVE_INFINITY,
        alive: true,
      });
    }
  }

  /** 重置整局（双方回到出生点满状态、基地 / 炮塔 / 全部被毁墙体复位、清空炮弹与统计） */
  reset(): void {
    this.shells = [];
    this.events = [];
    this.simTime = 0;
    this.stats = createEmptyStats();
    // 还原全部墙体（含被炸毁的基地城墙段与塔楼）并重置可破坏状态
    this.map.walls = this.baseBattle.active
      ? [...this.baseBattle.sourceMap.walls, ...buildBaseWalls(this.baseBattle.placements)]
      : [...this.baseBattle.sourceMap.walls];
    this.initWallStates();
    this.baseBattle.reset();
    this.baseOverloadAnnounced = false;
    // 恢复完整组装（含可能已被打掉的转盘探测器），再重置车辆状态与动力学
    this.player.assembled = assembleUnit(this.player.blueprint);
    this.enemy.assembled = assembleUnit(this.enemy.blueprint);
    resetTankState(this.player, this.playerSim, this.playerSpawn, this.playerFace);
    resetTankState(this.enemy, this.enemySim, this.enemySpawn, this.enemyFace);
    this.syncTankDynamics('player');
    this.syncTankDynamics('enemy');
    this.playerAimPoint = null;
    this.enemyAimPoint = null;
  }

  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  step(input: StepInput): void {
    const dt = Math.min(0.1, Math.max(0, input.dt));
    if (dt <= 0) return;
    // 任意一方基地被毁 → 对局立即结束：冻结战场，等待 reset（R）重开
    if (this.baseBattle.isOver) return;
    this.simTime += dt;

    this.stepRespawns();
    this.stepPlayerHull(dt, input);
    this.stepEnemyHull(dt, input);
    this.stepDetectors(dt, input);
    this.stepTankWeapons(
      this.player,
      this.playerSim,
      dt,
      () => input.fireHeld && this.player.alive,
      this.playerAimPoint,
    );
    this.stepTankWeapons(
      this.enemy,
      this.enemySim,
      dt,
      (turret, ts) =>
        input.enemyControlled ? input.enemyFireHeld === true : this.enemyWantsFire(input, turret, ts),
      this.enemyAimPoint,
    );
    this.stepBaseTurrets(dt);
    this.stepShells(dt);
  }

  /** 推进双方基地全部防御炮塔，把开火炮弹并入既有弹道系统（与坦克炮弹同口径飞行 / 撞墙 / 命中） */
  private stepBaseTurrets(dt: number): void {
    const targets: BaseTurretTarget[] = [
      { id: 'player', side: 'player', x: this.playerSim.x, y: this.playerSim.y, alive: this.player.alive },
      { id: 'enemy', side: 'enemy', x: this.enemySim.x, y: this.enemySim.y, alive: this.enemy.alive },
    ];
    const battle = this.baseBattle;
    const aliveBefore = { player: battle.bases.player.alive, enemy: battle.bases.enemy.alive };
    const shots = battle.step(dt, targets, this.rng);
    if (battle.inAssaultPhase && !this.baseOverloadAnnounced) {
      this.baseOverloadAnnounced = true;
      this.events.push({ type: 'baseOverload' });
    }
    // 总攻阶段核心熔毁：基地 HP 由过载扣除并可能归零（不经过炮弹命中路径）
    if (battle.active) {
      const destroyedSides: BaseSide[] = [];
      for (const side of BASE_SIDES) {
        if (aliveBefore[side] && !battle.bases[side].alive) destroyedSides.push(side);
      }
      if (destroyedSides.length > 0) {
        for (const side of destroyedSides) {
          const center = battle.placements[side].center;
          this.events.push({ type: 'baseDestroyed', side, x: center.x, y: center.y });
        }
        this.events.push({ type: 'victory', winner: battle.winner });
        this.shells = [];
      }
    }
    for (const s of shots) {
      this.shells.push({
        ownerKey: s.ownerSide,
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
      this.events.push({
        type: 'baseShot',
        owner: s.ownerSide,
        turretIndex: s.turretIndex,
        x: s.x,
        y: s.y,
        angle: s.angle,
      });
    }
  }

  /** 按当前坦克组装状态重算车体 / 共用平台动力学（探测器被打掉或重生恢复后调用） */
  private syncTankDynamics(key: TankKey): void {
    const tank = key === 'player' ? this.player : this.enemy;
    const hull = hullDynamicsOf(tank);
    const platform = platformDynamicsOf(tank);
    if (key === 'player') {
      this.playerHullDyn = hull;
      this.playerPlatformDyn = platform;
    } else {
      this.enemyHullDyn = hull;
      this.enemyPlatformDyn = platform;
    }
  }

  /**
   * 步进双方转盘探测器（src/turret/detector.ts）：
   * 探测原点与朝向随共用转盘（转盘中心 = 车体中心，角度 = 平台角）；
   * 目标 = 对方坦克（存活时）+ 对方基地核心（基地系统启用且存活时）；
   * 每帧接触与扫描形态（红外光束 / 雷达圆波）存入 tank.detector.frame 供渲染与读数使用。
   * 按键系统：玩家按住 detectorHeld（操控方案 detector 键，默认 F）才探测，松开 / 到点进入冷却；
   * 冷却结束需松开再按（新的按下沿）才会再次激活；被打掉后按键无效。
   */
  private stepDetectors(dt: number, input: StepInput): void {
    const keys: readonly TankKey[] = ['player', 'enemy'];
    for (const key of keys) {
      const tank = key === 'player' ? this.player : this.enemy;
      const sim = key === 'player' ? this.playerSim : this.enemySim;
      const det = tank.detector;
      if (!det) continue;
      if (!tank.alive) {
        det.frame = null;
        continue;
      }
      const platform: DetectorPlatform = {
        x: sim.x,
        y: sim.y,
        angle: sim.turrets[0]?.angle ?? sim.hullAngle,
        ownerSide: key,
      };
      const targets: DetectorTarget[] = [];
      const otherKey: TankKey = key === 'player' ? 'enemy' : 'player';
      const other = otherKey === 'player' ? this.player : this.enemy;
      const otherSim = otherKey === 'player' ? this.playerSim : this.enemySim;
      if (other.alive) {
        targets.push({
          id: `${otherKey}-tank`,
          side: otherKey,
          x: otherSim.x,
          y: otherSim.y,
          heading: otherSim.hullAngle,
          turretHeading: otherSim.turrets[0]?.angle ?? otherSim.hullAngle,
          alive: true,
        });
      }
      if (this.baseBattle.active && this.baseBattle.bases[otherKey].alive) {
        const center = this.baseBattle.placements[otherKey].center;
        targets.push({
          id: `${otherKey}-base`,
          side: otherKey,
          x: center.x,
          y: center.y,
          heading: 0,
          alive: true,
        });
      }
      const held = key === 'player' ? input.detectorHeld === true : input.enemyDetectorHeld === true;
      det.frame = stepDetector(det.state, det.spec, platform, targets, this.map, dt, held);
    }
  }

  /* ───────────── 玩家炮台微自动吸附 ───────────── */

  /**
   * 玩家某炮位在给定鼠标瞄准点下的微自动吸附结果（供渲染瞄准线与吸附提示，与实际步进同一套公式）。
   * 鼠标不在场地内返回 null；敌方阵亡或炮塔枢轴到敌方中心被墙体遮挡时返回原瞄准点且 active=false。
   */
  playerAssistedAim(_slotIndex: number, mouseAim: Point | null): TurretAimAssistResult | null {
    if (!mouseAim) return null;
    // 全部炮塔共用一块转动平台：瞄准基准取首个已装炮塔的安装座（与 stepPlayerHull 的平台步进基准一致）
    const leadSlot = this.player.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(this.player, this.playerSim, leadSlot);
    return this.assistAimFromPivot(pivot, mouseAim);
  }

  /** 以炮塔枢轴为基准计算吸附后的瞄准点：只对存活且弹道无遮挡的敌方生效 */
  private assistAimFromPivot(pivot: Point, mouseAim: Point): TurretAimAssistResult {
    let target: Point | null = null;
    if (this.player.alive && this.enemy.alive) {
      const ex = this.enemySim.x;
      const ey = this.enemySim.y;
      // 炮口到敌方中心被墙体截断时不吸附（己方基地城墙不挡己方炮弹）；避免把准星吸向打不到的目标
      if (raycastBulletWallDistance(this.map, pivot.x, pivot.y, ex, ey, 'player') === null) {
        target = { x: ex, y: ey };
      }
    }
    return applyTurretAimAssist(mouseAim, target, DEFAULT_TURRET_AIM_ASSIST);
  }

  /* ───────────── 主/副武器开火方向 ───────────── */

  /** 某坦克的主武器炮位：带武器且槽位序号最小的炮位（通常为主炮位 0） */
  private primaryWeaponTurretOf(tank: TankRuntime): TurretRuntime | null {
    let primary: TurretRuntime | null = null;
    for (const turret of tank.turrets) {
      if (!turret.weapon) continue;
      if (!primary || turret.slotIndex < primary.slotIndex) primary = turret;
    }
    return primary;
  }

  /** 某坦克主武器当前瞄准点（副武器向它微微靠拢） */
  private aimPointOf(key: TankKey): Point | null {
    return key === 'player' ? this.playerAimPoint : this.enemyAimPoint;
  }

  /**
   * 某炮位当前的开火方向角（rad）：
   * - 主武器（或无武器炮位）：直接以共用平台角 ts.angle 为准，即“以主武器的射击为准”；
   * - 副武器：在平台角基础上向主武器瞄准点微微靠拢（见 convergeSecondaryWeaponAngle）。
   */
  private turretFiringAngle(
    tank: TankRuntime,
    sim: VehicleSimState,
    turret: TurretRuntime,
    ts: TurretSimState,
    aimPoint: Point | null,
  ): number {
    const primary = this.primaryWeaponTurretOf(tank);
    if (!turret.weapon || !primary || primary.slotIndex === turret.slotIndex) return ts.angle;
    const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
    return convergeSecondaryWeaponAngle(
      ts.angle,
      pivot,
      aimPoint,
      DEFAULT_SECONDARY_WEAPON_CONVERGE,
    ).angle;
  }

  /** 对外查询某坦克某炮位当前开火方向角（供渲染炮口朝向与实际开火保持一致） */
  weaponFiringAngle(key: TankKey, slotIndex: number): number {
    const tank = key === 'player' ? this.player : this.enemy;
    const sim = key === 'player' ? this.playerSim : this.enemySim;
    const ts = sim.turrets.find((t) => t.slotIndex === slotIndex);
    if (!ts) return sim.turrets[0]?.angle ?? sim.hullAngle;
    const turret = tank.turrets.find((t) => t.slotIndex === slotIndex);
    if (!turret) return ts.angle;
    return this.turretFiringAngle(tank, sim, turret, ts, this.aimPointOf(key));
  }

  /* ───────────── 车体运动 ───────────── */

  private stepPlayerHull(dt: number, input: StepInput): void {
    const tank = this.player;
    const sim = this.playerSim;
    if (!tank.alive) {
      this.playerAimPoint = null;
      return;
    }
    this.playerAimPoint = null;

    stepVehicle(sim, {
      dt,
      hullMode: 'wasd',
      turretMode: 'mouse',
      hull: this.playerHullDyn,
      turretSlots: [this.playerPlatformDyn],
      platform: this.playerPlatformDyn,
      trackGauge: TRACK_GAUGE,
      chassisIntent: input.chassisIntent,
      turretKeyTurn: 0,
      mouseAim: input.mouseAim,
      resolveMouseAim: (_slotIndex, pivot) => {
        if (!input.mouseAim) return null;
        const aim = this.assistAimFromPivot(pivot, input.mouseAim);
        // 记录主武器当前瞄准点（微自动吸附后的点），供副武器开火时微微向它靠拢
        this.playerAimPoint = aim;
        return aim;
      },
      // 全部炮塔共用一块转动平台：瞄准基准取首个已装炮塔的安装座（安装座随平台一起公转）
      turretPivot: (slotIndex) => turretPivotWorld(tank, sim, slotIndex),
      bounds: innerBoundsOf(this.map),
      obstacles: [],
      hullRadius: HULL_RADIUS,
    });

    this.resolveTankWalls('player');
    this.separateTanks();

    if (isLethalAtPoint(this.map, sim.x, sim.y)) {
      this.events.push({ type: 'lethal', owner: 'player', x: sim.x, y: sim.y });
      this.explodeTank('player');
      return;
    }

    // 履带/轮胎滚动相位：取两侧履带速度绝对均值，原地转向也能驱动贴图滚动
    const avgTrack = (Math.abs(sim.leftTrackV) + Math.abs(sim.rightTrackV)) / 2;
    const dir = sim.leftTrackV + sim.rightTrackV >= 0 ? 1 : -1;
    tank.motionPhase += avgTrack * dt * dir;
  }

  /** 车体与地图墙体 / 基地核心的碰撞解算（己方基地城墙不阻挡己方坦克） */
  private resolveTankWalls(key: TankKey): void {
    const sim = key === 'player' ? this.playerSim : this.enemySim;
    const res = resolveHullAgainstMap(this.map, sim.x, sim.y, HULL_RADIUS, key);
    let px = res.x;
    let py = res.y;
    let pushX = res.pushX;
    let pushY = res.pushY;
    let hit = res.hit;
    // 基地核心同样是实体障碍（基地系统停用或基地被毁时不阻挡）
    const baseRes = this.baseBattle.resolveHull(px, py, HULL_RADIUS);
    if (baseRes.hit) {
      px = baseRes.x;
      py = baseRes.y;
      pushX += baseRes.pushX;
      pushY += baseRes.pushY;
      hit = true;
    }
    if (!hit) return;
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
    sim.x = px;
    sim.y = py;
  }

  private separateTanks(): void {
    if (!this.enemy.alive) return;
    const dx = this.playerSim.x - this.enemySim.x;
    const dy = this.playerSim.y - this.enemySim.y;
    const d = Math.hypot(dx, dy);
    if (d >= TANK_MIN_DISTANCE) return;
    if (d < 1e-4) {
      this.playerSim.x += TANK_MIN_DISTANCE;
    } else {
      const push = TANK_MIN_DISTANCE - d;
      this.playerSim.x += (dx / d) * push;
      this.playerSim.y += (dy / d) * push;
    }
    const res = resolveHullAgainstMap(this.map, this.playerSim.x, this.playerSim.y, HULL_RADIUS, 'player');
    let px = res.x;
    let py = res.y;
    const baseRes = this.baseBattle.resolveHull(px, py, HULL_RADIUS);
    if (baseRes.hit) {
      px = baseRes.x;
      py = baseRes.y;
    }
    this.playerSim.x = px;
    this.playerSim.y = py;
  }

  private stepEnemyHull(dt: number, input: StepInput): void {
    const tank = this.enemy;
    const sim = this.enemySim;
    if (!tank.alive) {
      this.enemyAimPoint = null;
      return;
    }

    // 联机模式：敌方由远程玩家驾驶，使用远程输入替代本地 AI
    if (input.enemyControlled) {
      this.enemyAimPoint = input.enemyMouseAim ?? null;
      stepVehicle(sim, {
        dt,
        hullMode: 'wasd',
        turretMode: 'mouse',
        hull: this.enemyHullDyn,
        turretSlots: [this.enemyPlatformDyn],
        platform: this.enemyPlatformDyn,
        trackGauge: TRACK_GAUGE,
        chassisIntent: input.enemyChassisIntent ?? ZERO_INTENT,
        turretKeyTurn: 0,
        mouseAim: input.enemyMouseAim ?? null,
        turretPivot: (slotIndex) => turretPivotWorld(tank, sim, slotIndex),
        bounds: innerBoundsOf(this.map),
        obstacles: [],
        hullRadius: HULL_RADIUS,
      });
      this.resolveTankWalls('enemy');
      if (isLethalAtPoint(this.map, sim.x, sim.y)) {
        this.events.push({ type: 'lethal', owner: 'enemy', x: sim.x, y: sim.y });
        this.explodeTank('enemy');
        return;
      }
      const avgTrack = (Math.abs(sim.leftTrackV) + Math.abs(sim.rightTrackV)) / 2;
      const dir = sim.leftTrackV + sim.rightTrackV >= 0 ? 1 : -1;
      tank.motionPhase += avgTrack * dt * dir;
      return;
    }

    this.enemyAimPoint = this.player.alive ? { x: this.playerSim.x, y: this.playerSim.y } : null;
    stepVehicle(sim, {
      dt,
      hullMode: 'wasd',
      turretMode: 'mouse',
      hull: this.enemyHullDyn,
      turretSlots: [this.enemyPlatformDyn],
      platform: this.enemyPlatformDyn,
      trackGauge: TRACK_GAUGE,
      chassisIntent: ZERO_INTENT,
      turretKeyTurn: 0,
      mouseAim: this.player.alive ? { x: this.playerSim.x, y: this.playerSim.y } : null,
      // 全部炮塔共用一块转动平台：瞄准基准取首个已装炮塔的安装座（安装座随平台一起公转）
      turretPivot: (slotIndex) => turretPivotWorld(tank, sim, slotIndex),
      bounds: innerBoundsOf(this.map),
      obstacles: [],
      hullRadius: HULL_RADIUS,
    });
  }

  /* ───────────── 武器开火 / 换弹 / 机械反馈 ───────────── */

  private stepTankWeapons(
    tank: TankRuntime,
    sim: VehicleSimState,
    dt: number,
    wantsFire: (turret: TurretRuntime, ts: TurretSimState) => boolean,
    aimPoint: Point | null,
  ): void {
    for (const turret of tank.turrets) {
      const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex) ?? null;

      // 1. 装填 / 射击间隔计时（用极小阈值吸收浮点残差，避免 0.1s 间隔被多拖一帧）
      const EPS = 1e-9;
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

      // 2. 开炮机械反馈（后坐 / 供弹轮 / 抛壳 / 炮口焰）
      if (turret.feedback && turret.weapon) {
        const w = turret.weapon;
        const reloading = turret.reloadLeft > EPS;
        turret.feedback.setReloadState({
          active: reloading,
          progress: reloading ? Math.min(1, Math.max(0, 1 - turret.reloadLeft / Math.max(0.05, w.reloadTime))) : 1,
        });
        turret.fireState = turret.feedback.update(dt);
      }

      // 3. 开火判定
      if (!tank.alive || !turret.weapon || !ts) continue;
      if (turret.reloadLeft > EPS || turret.cooldown > EPS || turret.ammo <= 0) continue;
      if (!wantsFire(turret, ts)) continue;

      const w = turret.weapon;
      const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
      const muzzleLocal = WEAPON_MODELS[w.id].muzzle;
      const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * tank.cellsPerMaster);
      // 主武器按平台角开火；副武器以主武器射击方向为准，微微向主武器瞄准点靠拢
      const fireAngle = this.turretFiringAngle(tank, sim, turret, ts, aimPoint);
      const spreadRad = this.deterministic ? 0 : degToRad((Math.random() * 2 - 1) * w.spreadDeg);
      const shotAngle = fireAngle + spreadRad;
      const x = pivot.x + Math.cos(fireAngle) * muzzleDist;
      const y = pivot.y + Math.sin(fireAngle) * muzzleDist;
      const v0 = w.muzzleVelocity;

      this.shells.push({
        ownerKey: tank.key,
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
      turret.feedback?.onShot();
      if (tank.key === 'player') this.stats.shots += 1;
      else this.stats.enemyShots += 1;

      if (turret.ammo <= 0) {
        const reloadTime = Math.max(0, w.reloadTime);
        turret.reloadLeft = reloadTime;
        if (reloadTime <= 0) turret.ammo = w.magazineSize;
        else {
          this.events.push({
            type: 'reloadStart',
            owner: tank.key,
            slotIndex: turret.slotIndex,
            weaponId: w.id,
            reloadTime,
          });
        }
      } else {
        turret.cooldown = Math.max(0, w.fireInterval);
      }

      this.events.push({
        type: 'shot',
        owner: tank.key,
        slotIndex: turret.slotIndex,
        weaponId: w.id,
        x,
        y,
        angle: shotAngle,
      });
    }
  }

  private enemyWantsFire(input: StepInput, _turret: TurretRuntime, ts: TurretSimState): boolean {
    if (!input.enemyFire || !this.player.alive) return false;
    // 与敌方平台瞄准基准一致：首个已装炮塔的安装座指向玩家
    const leadSlot = this.enemy.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(this.enemy, this.enemySim, leadSlot);
    const targetAngle = Math.atan2(this.playerSim.y - pivot.y, this.playerSim.x - pivot.x);
    return Math.abs(angleDifference(targetAngle, ts.angle)) < 0.05;
  }

  /* ───────────── 炮弹直线飞行与命中 ───────────── */

  private stepShells(dt: number): void {
    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const sh = this.shells[i];
      if (!sh) continue;
      const nx = sh.x + sh.vx * dt;
      const ny = sh.y + sh.vy * dt;
      const segLen = Math.hypot(nx - sh.x, ny - sh.y);
      if (segLen <= 1e-9) continue;

      // 按开火方过滤墙体：己方炮弹可穿过己方基地城墙，敌方城墙与地图既有墙体照常拦截
      const wallHit = raycastBulletWallHit(this.map, sh.x, sh.y, nx, ny, sh.ownerKey);
      const tWall = wallHit === null ? Number.POSITIVE_INFINITY : wallHit.distance / segLen;
      // 基地炮塔命中判定：只检测开火方的敌方基地存活炮塔（炮塔命中圆先于塔墙）
      const turretHit = this.baseBattle.resolveTurretHit(sh.ownerKey, sh.x, sh.y, nx, ny);
      const tTurret = turretHit === null ? Number.POSITIVE_INFINITY : turretHit.t;
      // 基地核心命中判定：只检测开火方的敌方基地（基地停用 / 已毁时不拦截）
      const baseHit = this.baseBattle.resolveShellHit(sh.ownerKey, sh.x, sh.y, nx, ny);
      const tBase = baseHit === null ? Number.POSITIVE_INFINITY : baseHit.t;

      const targetKey: TankKey = sh.ownerKey === 'player' ? 'enemy' : 'player';
      const target = targetKey === 'player' ? this.player : this.enemy;
      const targetSim = targetKey === 'player' ? this.playerSim : this.enemySim;
      let tHit: number | null = null;
      if (target.alive) {
        tHit = segmentCircleT(sh.x, sh.y, nx, ny, targetSim.x, targetSim.y, HIT_RADIUS);
      }

      // 炮塔架设在塔楼顶：瞄准炮塔时炮弹会先擦到圆形塔墙外环——若弹道到炮塔中心的最近距离
      // 不超过炮塔命中半径，则优先结算塔顶炮塔；只有瞄准塔墙外环（未对准炮塔）才伤害塔墙。
      const wall = wallHit?.wall ?? null;
      let resolvedTurret = turretHit;
      let resolvedTTurret = tTurret;
      let wallIsTurretTower = false;
      if (wall !== null && wall.shape === 'circle') {
        const onTower = this.baseBattle.turretOnTower(sh.ownerKey, wall.x, wall.y);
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
        this.events.push({
          type: 'hitTurret',
          target: resolvedTurret.side,
          turretIndex: resolvedTurret.turretIndex,
          x: resolvedTurret.x,
          y: resolvedTurret.y,
          damage: out.damageTaken,
          penetrated: out.hit.penetrated,
          blocked: out.hit.blocked,
          hpAfter: out.hpAfter,
          destroyedNow: out.destroyedNow,
        });
        this.shells.splice(i, 1);
        continue;
      }

      if (
        tWall <= 1 &&
        tWall <= tBase &&
        (tHit === null || tWall <= tHit)
      ) {
        const hx = sh.x + (nx - sh.x) * tWall;
        const hy = sh.y + (ny - sh.y) * tWall;
        if (sh.baseTurretIndex === undefined && sh.ownerKey === 'player') this.stats.wallHits += 1;
        let damage = 0;
        let penetrated = false;
        let blocked = false;
        let hpAfter = -1;
        let destroyed = false;
        let wallName = '';
        let wallId: string | null = null;
        if (wall) {
          wallId = wall.id;
          const state = this.wallStates.get(wall.id);
          if (state) {
            wallName = state.name;
            if (state.alive && state.destructible) {
              const hit = evaluateHit(sh.weapon, state.defense, {
                distance: sh.traveled + tWall * segLen,
              });
              damage = Math.max(0, Number.isFinite(hit.damage) ? hit.damage : 0);
              penetrated = hit.penetrated;
              blocked = hit.blocked;
              state.hp = Math.max(0, state.hp - damage);
              hpAfter = state.hp;
              if (state.hp <= 0) {
                state.alive = false;
                destroyed = true;
                // 从有效地图移除：车体碰撞 / 炮弹弹道 / 炮塔视线 / 底图渲染立即从缺口放行
                this.map.walls = this.map.walls.filter((w) => w.id !== state.id);
              }
            } else {
              hpAfter = Number.isFinite(state.hp) ? state.hp : -1;
            }
          }
        }
        const dirLen = Math.hypot(sh.vx, sh.vy) || 1;
        const dirX = sh.vx / dirLen;
        const dirY = sh.vy / dirLen;
        this.events.push({
          type: 'hitWall',
          x: hx,
          y: hy,
          weaponId: sh.weaponId,
          wallId,
          wallName,
          damage,
          penetrated,
          blocked,
          hpAfter,
          destroyed,
          dirX,
          dirY,
        });
        if (destroyed && wall) {
          this.events.push({ type: 'wallDestroyed', wallId: wall.id, wallName, x: hx, y: hy, dirX, dirY });
        }
        this.shells.splice(i, 1);
        continue;
      }

      if (baseHit !== null && tBase <= 1 && tBase <= tTurret && (tHit === null || tBase <= tHit)) {
        const distAtHit = sh.traveled + tBase * segLen;
        const out = this.baseBattle.applyWeaponHit(baseHit.side, sh.weapon, distAtHit);
        this.events.push({
          type: 'hitBase',
          target: baseHit.side,
          x: baseHit.x,
          y: baseHit.y,
          damage: out.damageTaken,
          penetrated: out.hit.penetrated,
          blocked: out.hit.blocked,
          hpAfter: out.hpAfter,
          destroyedNow: out.destroyedNow,
        });
        this.shells.splice(i, 1);
        if (out.destroyedNow) {
          const center = this.baseBattle.placements[baseHit.side].center;
          this.events.push({ type: 'baseDestroyed', side: baseHit.side, x: center.x, y: center.y });
          this.events.push({ type: 'victory', winner: out.winner ?? otherBaseSide(baseHit.side) });
          // 对局结束：清空在飞炮弹并停止本帧后续弹道结算
          this.shells = [];
          return;
        }
        continue;
      }

      if (tHit !== null && tHit <= 1) {
        // 转盘探测器拦截：受弹圆以车体中心为圆心（半径 ≤ 车体命中半径）。
        // 若本帧即将命中车体的弹道在车体中心处穿过探测器受弹圆，则由外露探测器先吸收这一发（被打掉后不再拦截）。
        const targetDet = target.detector;
        if (targetDet && isDetectorOperational(targetDet.state)) {
          const ux = (nx - sh.x) / segLen;
          const uy = (ny - sh.y) / segLen;
          const rx = targetSim.x - sh.x;
          const ry = targetSim.y - sh.y;
          const along = rx * ux + ry * uy;
          const perp = Math.abs(rx * uy - ry * ux);
          const detRadius = Math.max(0, targetDet.spec.hitRadius);
          if (along > 0 && perp <= detRadius + 1e-9) {
            const entry = Math.max(0, along - Math.sqrt(Math.max(0, detRadius * detRadius - perp * perp)));
            const hitDist = Math.min(entry, segLen);
            const dx = sh.x + ux * hitDist;
            const dy = sh.y + uy * hitDist;
            const out = applyWeaponHitToDetector(targetDet.state, targetDet.spec, sh.weapon, sh.traveled + hitDist);
            this.events.push({
              type: 'hitDetector',
              target: targetKey,
              kind: targetDet.kind,
              x: dx,
              y: dy,
              damage: out.damageTaken,
              penetrated: out.hit.penetrated,
              blocked: out.hit.blocked,
              hpAfter: out.hpAfter,
              destroyed: out.destroyed,
            });
            this.shells.splice(i, 1);
            if (out.destroyedNow) {
              targetDet.frame = null;
              // 被打掉：从转盘脱落，按未装探测器的基准重算整车压重与平台方向机（质量 / 惯量 / 功耗一并卸除）
              target.assembled = assembleUnit({ ...target.blueprint, detector: null });
              this.syncTankDynamics(targetKey);
              this.events.push({ type: 'detectorDestroyed', target: targetKey, kind: targetDet.kind, x: dx, y: dy });
            }
            continue;
          }
        }

        const hx = sh.x + (nx - sh.x) * tHit;
        const hy = sh.y + (ny - sh.y) * tHit;
        const distAtHit = sh.traveled + tHit * segLen;
        const out = applyWeaponHitToHull(
          target.life,
          sh.weapon,
          target.assembled.summary.frontDefense,
          distAtHit,
        );
        // 基地炮塔炮弹不混入玩家 / 敌方坦克的射击统计
        if (sh.baseTurretIndex === undefined) {
          if (targetKey === 'enemy') {
            this.stats.hits += 1;
            this.stats.damageDealt += out.damageTaken;
          } else {
            this.stats.enemyHits += 1;
            this.stats.enemyDamage += out.damageTaken;
          }
        }
        this.events.push({
          type: 'hitTank',
          target: targetKey,
          x: hx,
          y: hy,
          damage: out.damageTaken,
          penetrated: out.hit.penetrated,
          blocked: out.hit.blocked,
          hpAfter: out.hpAfter,
        });
        this.shells.splice(i, 1);
        if (out.coreDestroyedNow) this.explodeTank(targetKey);
        continue;
      }

      sh.x = nx;
      sh.y = ny;
      sh.traveled += segLen;
      if (sh.traveled >= sh.maxDistance) this.shells.splice(i, 1);
    }
  }

  /* ───────────── 核心殉爆与重生 ───────────── */

  private explodeTank(key: TankKey): void {
    const tank = key === 'player' ? this.player : this.enemy;
    if (!tank.alive) return;
    if (!tank.life.coreDestroyed) applyDamageToHull(tank.life, tank.life.maxHp + 1);
    tank.alive = false;
    tank.respawnAt = this.simTime + RESPAWN_DELAY;

    const sim = key === 'player' ? this.playerSim : this.enemySim;
    const pos = { x: sim.x, y: sim.y };
    sim.hullV = 0;
    sim.hullOmega = 0;
    sim.leftTrackV = 0;
    sim.rightTrackV = 0;
    for (const t of sim.turrets) t.omega = 0;

    const surv = computeUnitSurvival(tank.assembled);
    this.events.push({
      type: 'explode',
      owner: key,
      x: pos.x,
      y: pos.y,
      radius: surv.blastRadius,
      coreEnergy: surv.coreEnergy,
    });
    if (key === 'player') this.stats.deaths += 1;
    else this.stats.kills += 1;

    // 殉爆范围伤害：按既有 survival 公式结算，墙体完全隔开则不受伤害
    const otherKey: TankKey = key === 'player' ? 'enemy' : 'player';
    const other = otherKey === 'player' ? this.player : this.enemy;
    if (!other.alive) return;
    const otherSim = otherKey === 'player' ? this.playerSim : this.enemySim;
    // 殉爆冲击波按爆炸方阵营过滤墙体：己方基地城墙不隔断己方殉爆
    const occluded = raycastBulletWallDistance(this.map, pos.x, pos.y, otherSim.x, otherSim.y, key) !== null;
    const outcome = resolveCoreExplosion(tank.assembled, pos, [
      {
        id: otherKey,
        x: otherSim.x,
        y: otherSim.y,
        defense: other.assembled.summary.frontDefense,
        hp: other.life.hp,
        occluded,
      },
    ]);
    const result = outcome.results[0];
    if (!result || result.damage <= 0) return;
    const applied = applyDamageToHull(other.life, result.damage);
    this.events.push({
      type: 'blastHit',
      target: otherKey,
      x: otherSim.x,
      y: otherSim.y,
      damage: applied.damageTaken,
      hpAfter: applied.hpAfter,
    });
    if (applied.coreDestroyedNow) this.explodeTank(otherKey);
  }

  private stepRespawns(): void {
    const keys: readonly TankKey[] = ['player', 'enemy'];
    for (const key of keys) {
      const tank = key === 'player' ? this.player : this.enemy;
      if (tank.alive || this.simTime < tank.respawnAt) continue;
      // 基地存活且对局未结束才允许重生（基地被毁 = 对局结束，不再重生）
      if (!this.baseBattle.canRespawn(key)) continue;
      const sim = key === 'player' ? this.playerSim : this.enemySim;
      const spawn = this.baseBattle.getSpawn(key);
      // 重生恢复完整组装（含可能已被打掉的转盘探测器）与对应动力学
      tank.assembled = assembleUnit(tank.blueprint);
      resetTankState(tank, sim, { x: spawn.x, y: spawn.y }, spawn.faceAngle);
      this.syncTankDynamics(key);
      this.events.push({ type: 'respawn', owner: key, x: spawn.x, y: spawn.y });
    }
  }
}
