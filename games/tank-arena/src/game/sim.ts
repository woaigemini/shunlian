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
  findNearestPassablePoint,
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
  syncHullMaxHp,
  type AssembledUnit,
  type HullLifeState,
  type UnitBlueprint,
  type UnitSurvivalStats,
} from '../unit';
import { reorderLineupForStart } from '../garage/garageModel';
import { WeaponFireFeedback, type WeaponFireVisualState } from '../weapons/fireFeedback';
import { evaluateHit, maxFlightDistance } from '../weapons/formulas';
import { WEAPON_MODELS } from '../weapons/weaponModel';
import { WEAPON_CATALOG } from '../weapons/catalog';
import type { WeaponKind, WeaponSpec } from '../weapons/types';
import type { ResolvedTurretSpecifics } from '../turret/spec';
import {
  chargeFanOffsets,
  chargeRateScale,
  chargeShotCountByRatio,
  getTurretChargeSpec,
  TURRET_CHARGE_HIT_VULNERABILITY,
  TURRET_CHARGE_MAGAZINE,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_MOVE_DEBUFF,
  type TurretChargeSpec,
} from '../turret/charge';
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
import { selectChargeLock, type ChargeLockResult } from '../turret/chargeLock';
import {
  BASE_PARKING_SLOTS,
  BASE_SIDES,
  BaseBattle,
  baseLocalToWorld,
  baseSpecForMode,
  buildBaseWalls,
  otherBaseSide,
  type BaseSide,
  type BaseTurretTarget,
} from '../base';
import { getWallSpec } from '../mapTerrain';
import {
  BotController,
  type BotDecision,
  type BotSelfSnapshot,
  type BotUnitSnapshot,
  type BotWorldSnapshot,
} from './bot/controller';
import {
  assignTeamTactics,
  defaultTacticForDifficulty,
  type BotDifficultyId,

} from './bot/tactics';
import { NeuralBotController } from './bot/neural/controller';
import { NEURAL_STYLES, type NeuralStyleId } from './bot/neural/styles';
import type { NeuralStore } from './bot/neural/store';
import {
  STAR_MAX_LEVEL,
  STAR_RULES,
  StarField,
  normalizeStarLevel,
  starHullSpeedMultiplier,
  starMaxHpMultiplier,
  starReloadMultiplier,
  starTurretSpeedMultiplier,
  type StarLevel,
  type StarPickup,
} from './starSystem';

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

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/* ───────────────────────── 运行时类型 ───────────────────────── */

/** 战斗单位唯一键：'player' 为玩家本人，'ally-N' 为友方 AI，'enemy' / 'enemy-N' 为敌方 AI */
export type TankKey = string;

/** 阵营：player = 玩家队伍，enemy = 敌方队伍 */
export type BattleSide = 'player' | 'enemy';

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
  /**
   * 炮台平台共享蓄力（同一炮台的所有武器共用一套蓄力键 / 蓄力弹库 / 蓄力冷却）。
   * 各武器按自己的 chargeTime 充能，松开时同帧释放各自弹幕，平台只消耗 1 发蓄力弹。
   */
  charge: number;
  /** 平台满蓄时长：取平台上所有蓄力武器中最长的有效蓄力时间 */
  chargeDuration: number;
  /** 平台满蓄后的保持上限：取平台上所有蓄力武器中最大的 fullHoldTime */
  chargeFullHoldLimit: number;
  /** 平台是否正在蓄力 */
  chargeActive: boolean;
  /** 平台满蓄后已继续保持的时间（秒） */
  chargeFullHeld: number;
  /** 上一步蓄力键是否按住（平台级按下沿 / 松开沿） */
  chargeHeld: boolean;
  /** 平台共享蓄力冷却剩余（秒） */
  chargeCooldown: number;
  /** 上次释放的平台蓄力冷却总时长（秒，供 HUD 画进度环） */
  chargeCooldownDuration: number;
  /** 炮台专属蓄力弹库：当前弹量（与普通弹匣完全分开） */
  chargeAmmo: number;
  /** 炮台专属蓄力弹库容量 */
  chargeAmmoMax: number;
  /** 蓄力锁定（探测器接触 → 蓄力自瞄）：null = 未锁定；
   * 仅在蓄力中由探测器新鲜车辆接触刷新 */
  chargeLock: ChargeLockResult | null;
  /** 炮台转盘探测器（红外 / 雷达二选一；未装为 null） */
  detector: DetectorRuntime | null;
  alive: boolean;
  respawnAt: number;
  /** 本局星阶 0–3：永久数值加成；被击毁时全部掉落清零，且掉落的星不可拾取 */
  starLevel: StarLevel;
  /** 星辉超载截止时间（simTime，0 = 无） */
  overdriveUntil: number;
  /** 是否正在超载（动力学与武器节奏读取；与 overdriveUntil 同步维护） */
  overdriveActive: boolean;
  /** 团队模式：待转移的溢出星数量 */
  pendingOverflowStars: number;
  /** 团队模式：溢出星可转移截止时间（simTime） */
  pendingOverflowUntil: number;
}

export interface ShellState {
  ownerKey: TankKey;
  /** 开火方阵营（用于基地城墙 / 基地炮塔 / 统计口径） */
  ownerSide: BattleSide;
  slotIndex: number;
  /** 若由基地防御炮塔发射：记录炮塔序号（0 主炮塔，1.. 副炮塔）；坦克炮弹为 undefined */
  baseTurretIndex?: number;
  weaponId: WeaponKind;
  weapon: WeaponSpec;
  /** 蓄力弹体视觉种类（普通射击为 undefined；蓄力弹不是普通炮弹） */
  chargeVisual?: 'pellet' | 'salvo' | 'ap';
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
  | { type: 'reloadEnd'; owner: TankKey; slotIndex: number; weaponId: WeaponKind }
  | {
      type: 'chargeStart';
      owner: TankKey;
      slotIndex: number;
      weaponId: WeaponKind;
      /** 本次满蓄时长（秒，含副武器惩罚） */
      chargeTime: number;
    }
  | { type: 'chargeReady'; owner: TankKey; slotIndex: number; weaponId: WeaponKind }
  | {
      type: 'chargeRelease';
      owner: TankKey;
      slotIndex: number;
      weaponId: WeaponKind;
      x: number;
      y: number;
      /** 本次齐射弹丸数 */
      shots: number;
      /** 释放时的蓄力进度 [0,1] */
      chargeRatio: number;
    }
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
      /** 是否由本地玩家的主武器直接命中（用于只显示玩家自己的命中标记） */
      byPlayer?: boolean;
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
      /** 是否由本地玩家的主武器直接命中（队友 AI / 基地炮塔不算） */
      byPlayer?: boolean;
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
      /** 是否由本地玩家的主武器直接命中（用于只显示玩家自己的命中标记） */
      byPlayer?: boolean;
    }
  | { type: 'detectorDestroyed'; target: TankKey; kind: DetectorKind; x: number; y: number }
  | {
      type: 'garageChoiceRequired';
      /** 按当前队列顺序排列的剩余可选坦克 */
      available: UnitBlueprint[];
      total: number;
    }
  | {
      type: 'respawn';
      owner: TankKey;
      x: number;
      y: number;
      /** 车库补车时的下一辆序号（0-based）；普通单人重生为 undefined */
      garageIndex?: number;
      garageTotal?: number;
      blueprintName?: string;
    }
  | { type: 'lethal'; owner: TankKey; x: number; y: number }
  | { type: 'starSpawn'; starId: string; x: number; y: number; pair: 0 | 1 | 2 }
  | { type: 'starExpire'; starId: string; x: number; y: number }
  | {
      type: 'starPickup';
      owner: TankKey;
      starId: string;
      x: number;
      y: number;
      /** 拾取后的星阶（溢出时保持 3） */
      level: StarLevel;
      /** 是否满星溢出的星 */
      overflow: boolean;
    }
  | {
      type: 'starDrop';
      owner: TankKey;
      x: number;
      y: number;
      /** 本次死亡掉落的星数（掉落物不可拾取，随坦克一起消失） */
      stars: number;
    }
  | { type: 'starOverdrive'; owner: TankKey; x: number; y: number; duration: number }
  | { type: 'starTransfer'; from: TankKey; to: TankKey; x: number; y: number; level: StarLevel }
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
      /** 是否由本地玩家的主武器直接命中（用于只显示玩家自己的命中标记） */
      byPlayer?: boolean;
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
  /** 玩家是否按住蓄力键（默认鼠标右键 / C）：长按蓄力，松开释放齐射 */
  chargeHeld?: boolean;
  /** 敌方是否还击（单机 AI 模式使用；enemyControlled 为 true 时忽略） */
  enemyFire?: boolean;
  /** 玩家是否按住探测器操作键（操控方案 detector，默认 F）：按下去才探测，松开 / 到点进入冷却 */
  detectorHeld?: boolean;
  /** 敌方是否按住探测器按键（敌方 AI 预留；缺省不按） */
  enemyDetectorHeld?: boolean;
  /** 联机模式：远程玩家是否按住蓄力键 */
  enemyChargeHeld?: boolean;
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
  /**
   * 车库制玩家队列（6 台，按顺序出场）：
   * 一场战斗中一次只上场 1 台，阵亡后等待 RESPAWN_DELAY 再补下一辆；
   * 缺省空数组 = 保持旧的单台无限重生行为。
   */
  playerGarage?: UnitBlueprint[];
  /** 首台出战坦克在车库中的序号（0–5）；其余按原顺序跟随 */
  playerGarageStartIndex?: number;
  /** 可选：显式启用 / 停用基地系统；缺省按基地选址与城墙体校验结果自动判定 */
  baseEnabled?: boolean;
  /**
   * 确定性模式：关闭武器随机散布（含基地炮塔），供 P2P 输入锁步联机使用。
   * 双方使用同一份代码、同一固定步长和同一输入帧时，模拟结果保持一致。
   */
  deterministic?: boolean;
  /** 自定义随机源（返回 [0,1)）；确定性模式缺省为零散布 */
  rng?: () => number;
  /**
   * 团队模式队友映射（可选）：开启后，满星溢出的星会进入 20s 转移窗口，
   * 可由调用方通过 transferOverflowStar(from, to) 转给映射中的队友；
   * 缺省（1v1）直接转为星辉超载。
   */
  starAllies?: Partial<Record<TankKey, TankKey>>;
  /**
   * 人机对战团队配置（可选）：
   * - 缺省不创建任何 AI（保持旧行为，供既有纯逻辑测试使用）；
   * - GameApp 单人模式总会传入，按菜单选择生成 1v1 / 2v2 / 3v3。
   */
  team?: TeamBattleOptions;
}

/** 人机对战团队配置 */
export interface TeamBattleOptions {
  /** 敌方 AI 数量（1-3）；默认 1 */
  enemies?: number;
  /** 友方 AI 数量；默认 = enemies - 1（1v1 / 2v2 / 3v3 对称） */
  allies?: number;
  /** AI 操作水平（瞄准 / 反应 / 提前量） */
  difficulty?: BotDifficultyId;
  /** 玩家本人之外的友方 AI 蓝图（缺省使用玩家蓝图） */
  allyBlueprints?: UnitBlueprint[];
  /** 敌方 AI 蓝图（缺省使用 enemyBlueprint） */
  enemyBlueprints?: UnitBlueprint[];
  /** 友方 AI 作战程序（内置 ID 或本地导入的 custom- 程序；缺省按阵营轮转分配） */
  allyTactics?: string[];
  /** 敌方 AI 作战程序（内置 ID 或本地导入的 custom- 程序；缺省按阵营轮转分配） */
  enemyTactics?: string[];
  /**
   * 神经网络敌方 AI 风格：
   * - 单个风格：所有敌方 AI 使用该风格；
   * - 'mixed'：按 NEURAL_STYLES 轮转分配，让 2v2 / 3v3 出现不同性格的神经网络 AI。
   * 传入后优先于 enemyTactics。
   */
  neuralStyle?: NeuralStyleId | 'mixed';
  /** 更细粒度：逐台敌方 AI 指定神经网络风格（长度不足时循环） */
  neuralStyles?: NeuralStyleId[];
  /** 测试 / 自定义持久化；缺省浏览器 localStorage */
  neuralStore?: NeuralStore;
  /** 战术轮转种子：不同战斗会话可不同，同一会话内固定 */
  tacticSeed?: number;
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
    charge: 0,
    chargeDuration: 0,
    chargeFullHoldLimit: 0,
    chargeActive: false,
    chargeFullHeld: 0,
    chargeHeld: false,
    chargeCooldown: 0,
    chargeCooldownDuration: 0,
    chargeAmmo: TURRET_CHARGE_MAGAZINE,
    chargeAmmoMax: TURRET_CHARGE_MAGAZINE,
    chargeLock: null,
    detector,
    alive: true,
    respawnAt: 0,
    starLevel: 0,
    overdriveUntil: 0,
    overdriveActive: false,
    pendingOverflowStars: 0,
    pendingOverflowUntil: 0,
  };
}

export function hullDynamicsOf(tank: TankRuntime): HullDynamics {
  const u = tank.assembled;
  const s = u.summary;
  // 星阶 / 星辉超载只提升机动，不改变车体尺寸与碰撞口径
  const speedMul = starHullSpeedMultiplier(tank.starLevel, tank.overdriveActive);
  return {
    maxSpeed: s.maxSpeed * speedMul,
    maxReverseSpeed: s.maxSpeed * 0.65 * speedMul,
    launchAcceleration: s.launchAcceleration * speedMul,
    maxTurnSpeed: s.maxTurnSpeed * speedMul,
    maxTurnAcceleration: s.maxTurnAcceleration * speedMul,
    hullAccelerationAt: (v) => u.hullAccelerationAt(v / speedMul) * speedMul,
    hullTurnAccelerationAt: (w) => u.hullTurnAccelerationAt(w / speedMul) * speedMul,
  };
}

/** 全部炮塔共用的转动平台动力学：所有已装炮塔合并为一个平台方向机，共用一个平台转角 */
export function platformDynamicsOf(tank: TankRuntime): TurretSlotDynamics {
  const p = tank.assembled.platform;
  const speedMul = starTurretSpeedMultiplier(tank.starLevel, tank.overdriveActive);
  return {
    index: tank.turrets[0]?.slotIndex ?? 0,
    maxTurnSpeed: p.maxTurnSpeed * speedMul,
    maxTurnAcceleration: p.maxTurnAcceleration * speedMul,
    turnAccelerationAt: (w: number) => p.turnAccelerationAt(w / speedMul) * speedMul,
  };
}

/**
 * 设置坦克星阶（0–3）并同步血条上限：
 * - 升星按比例保留当前血量（满血升星 = 直接回满新增上限）；
 * - 降星（死亡掉落 / 重置）只下调上限，当前血量不凭空增加。
 */
export function applyTankStarLevel(tank: TankRuntime, level: number): StarLevel {
  const next = normalizeStarLevel(level);
  if (next === tank.starLevel) return next;
  tank.starLevel = next;
  syncHullMaxHp(tank.life, tank.survival.maxHullHp * starMaxHpMultiplier(next), true);
  return next;
}

/** 清空坦克的全部星阶与临时星状态（整局重置时使用） */
export function clearTankStars(tank: TankRuntime): void {
  tank.starLevel = 0;
  tank.overdriveUntil = 0;
  tank.overdriveActive = false;
  tank.pendingOverflowStars = 0;
  tank.pendingOverflowUntil = 0;
  syncHullMaxHp(tank.life, tank.survival.maxHullHp, false);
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
  sim.reverseShift = undefined;
  sim.lastNonZeroDriveDir = undefined;
  sim.driveNeutralTime = 0;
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
  tank.charge = 0;
  tank.chargeDuration = 0;
  tank.chargeFullHoldLimit = 0;
  tank.chargeActive = false;
  tank.chargeFullHeld = 0;
  tank.chargeHeld = false;
  tank.chargeCooldown = 0;
  tank.chargeCooldownDuration = 0;
  tank.chargeAmmo = TURRET_CHARGE_MAGAZINE;
  tank.chargeAmmoMax = TURRET_CHARGE_MAGAZINE;
  tank.chargeLock = null;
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

/** 对局最长时长（秒）：20 分钟仍未分出胜负直接判平局 */
export const MATCH_DRAW_TIME = 1200;

/** 单个战斗单位（玩家 / 友方 AI / 敌方 AI）的完整运行时 */
export interface BattleUnit {
  readonly key: TankKey;
  readonly side: BattleSide;
  /** 是否玩家本人操控 */
  readonly isPlayer: boolean;
  tank: TankRuntime;
  sim: VehicleSimState;
  hullDyn: HullDynamics;
  platformDyn: TurretSlotDynamics;
  readonly spawn: Point;
  readonly face: number;
  /** 当前瞄准点（玩家为鼠标吸附后的点，AI 为控制器输出） */
  aimPoint: Point | null;
  /** AI 控制器（玩家本人为 null） */
  bot: BotController | NeuralBotController | null;
  /** 本帧 AI 决策（玩家单位 / 已阵亡单位可能为 null） */
  botDecision: BotDecision | null;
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
  /** 星场：地图四角星位、成对刷新、拾取竞争与超时
   * （P2P 确定性，不依赖外部随机源） */
  readonly stars: StarField;
  /** 全部参战单位（顺序：玩家本人 → 友方 AI → 敌方 AI） */
  readonly units: BattleUnit[] = [];
  shells: ShellState[] = [];
  simTime = 0;
  stats: GameStats = createEmptyStats();

  private readonly unitIndex = new Map<TankKey, BattleUnit>();
  private events: SimEvent[] = [];
  /** 团队模式队友映射：仅当 from → to 在此映射中时允许转移溢出星 */
  private readonly starAllies: Partial<Record<TankKey, TankKey>>;
  private readonly starTeamMode: boolean;
  /** 总攻阶段提示事件是否已派发（reset 时清零） */
  private baseOverloadAnnounced = false;
  /** 20 分钟平局是否已判定（reset 时清零） */
  private matchEnded = false;
  /** 确定性联机模式：禁用随机散布 */
  private readonly deterministic: boolean;
  /** 随机源：开火散布与基地炮塔散布共用 */
  private readonly rng: () => number;
  /** 本帧团队集火目标（每方一个） */
  private focusTarget: Record<BattleSide, TankKey | null> = { player: null, enemy: null };
  /** 神经网络 AI 的本场学习是否已结算（避免同一局重复训练） */
  private neuralEpisodeSettled = false;
  private readonly neuralStore: NeuralStore | undefined;
  /** 玩家车库队列（按顺序补车）；空数组 = 旧单台模式 */
  private playerGarageLineup: UnitBlueprint[];
  private playerGarageIndex = 0;
  /** 玩家阵亡后是否正在等待「选择下一台车库坦克」 */
  private playerGarageChoicePending = false;
  /** 玩家是否由 AI 全权托管（退出游戏） */
  private playerAutopilotActive = false;
  /** 玩家是否启用 AI 自动瞄准（仍由玩家驾驶 / 开火） */
  private playerAutoAimActive = false;
  /** 联机对手离开后，敌方单位由 AI 接管 */
  private enemyAutopilotActive = false;

  constructor(options: GameSimOptions) {
    this.deterministic = options.deterministic === true;
    this.rng = options.rng ?? (this.deterministic ? () => 0.5 : Math.random);
    this.starAllies = options.starAllies ?? {};
    this.starTeamMode = Object.keys(this.starAllies).length > 0;
    this.playerGarageLineup = reorderLineupForStart(
      options.playerGarage ?? [],
      options.playerGarageStartIndex ?? 0,
    );
    const team = options.team;
    this.neuralStore = team?.neuralStore;
    const enemyCount = team ? clampInt(team.enemies ?? 1, 1, 3) : 1;
    const allyCount = team ? clampInt(team.allies ?? Math.max(0, enemyCount - 1), 0, 2) : 0;
    const teamSize = Math.max(enemyCount, allyCount + 1);
    this.baseBattle = new BaseBattle({
      map: options.map,
      ...(options.baseEnabled !== undefined ? { active: options.baseEnabled } : {}),
      // 团队模式基地 HP 与 balance-lab 同口径：1v1 3000 / 2v2 4200 / 3v3 4800
      spec: baseSpecForMode(teamSize),
      // 同帧双毁且基地伤害完全相同时的第二判定：剩余坦克总血量更高的一方获胜
      tieBreakStrength: (side) => {
        let total = 0;
        for (const unit of this.units) {
          if (unit.side !== side || !unit.tank.alive || unit.tank.life.coreDestroyed) continue;
          total += Math.max(0, unit.tank.life.hp);
        }
        return total;
      },
    });
    this.map = this.baseBattle.map;
    this.stars = new StarField(this.map);
    this.initWallStates();

    const difficulty: BotDifficultyId = team?.difficulty ?? 'normal';
    const tacticSeed = team?.tacticSeed ?? 0;
    const allyTactics = !team
      ? []
      : team.allyTactics && team.allyTactics.length > 0
        ? team.allyTactics
        : assignTeamTactics('player', allyCount, tacticSeed, difficulty);
    const enemyTactics = !team
      ? []
      : team.enemyTactics && team.enemyTactics.length > 0
        ? team.enemyTactics
        : assignTeamTactics('enemy', enemyCount, tacticSeed + 1, difficulty);
    const neuralStyles: NeuralStyleId[] = !team
      ? []
      : team.neuralStyles && team.neuralStyles.length > 0
        ? team.neuralStyles
        : team.neuralStyle === 'mixed'
          ? NEURAL_STYLES.map((style) => style.id)
          : team.neuralStyle
            ? [team.neuralStyle]
            : [];

    // 玩家本人：车库制时首发为车库第 1 台，否则沿用单台蓝图
    const playerSpawn = this.spawnForUnit('player', 0, allyCount + 1);
    const playerStartBlueprint = this.playerGarageLineup[0] ?? options.playerBlueprint;
    this.addUnit('player', 'player', true, playerStartBlueprint, playerSpawn, null, null);
    // 友方 AI
    for (let i = 0; i < allyCount; i += 1) {
      const blueprint = team?.allyBlueprints?.[i] ?? options.playerBlueprint;
      const spawn = this.spawnForUnit('player', i + 1, allyCount + 1);
      const tactic = allyTactics.length === 1 ? allyTactics[0]! : allyTactics[i] ?? defaultTacticForDifficulty(difficulty);
      this.addUnit(`ally-${i + 1}`, 'player', false, blueprint, spawn, tactic, difficulty);
    }
    // 敌方 AI：第一个沿用 'enemy' 键保持既有事件 / 渲染兼容
    for (let i = 0; i < enemyCount; i += 1) {
      const blueprint = team?.enemyBlueprints?.[i] ?? options.enemyBlueprint;
      const spawn = this.spawnForUnit('enemy', i, enemyCount);
      const tactic = team
        ? enemyTactics.length === 1
          ? enemyTactics[0]!
          : enemyTactics[i] ?? defaultTacticForDifficulty(difficulty)
        : null;
      const neuralStyle = neuralStyles.length > 0 ? neuralStyles[i % neuralStyles.length]! : null;
      this.addUnit(
        i === 0 ? 'enemy' : `enemy-${i + 1}`,
        'enemy',
        false,
        blueprint,
        spawn,
        tactic,
        team ? difficulty : null,
        neuralStyle,
      );
    }

    // 团队模式自动建立溢出星转移映射：所有 AI 都向本队队长（玩家 or 第一个敌人）转移
    if (!options.starAllies && (allyCount > 0 || enemyCount > 1)) {
      const map: Partial<Record<TankKey, TankKey>> = {};
      for (const unit of this.units) {
        if (unit.isPlayer) continue;
        map[unit.key] = unit.side === 'player' ? 'player' : 'enemy';
      }
      this.starAllies = map;
      this.starTeamMode = true;
    }
  }

  /** 兼容旧 API：玩家本人 */
  get player(): TankRuntime {
    return this.unitByKey('player').tank;
  }

  /** 兼容旧 API：第一台敌方坦克 */
  get enemy(): TankRuntime {
    return this.firstEnemyUnit().tank;
  }

  get playerSim(): VehicleSimState {
    return this.unitByKey('player').sim;
  }

  get enemySim(): VehicleSimState {
    return this.firstEnemyUnit().sim;
  }

  get playerUnit(): BattleUnit {
    return this.unitByKey('player');
  }

  /** 车库制：玩家本场车库队列（空数组表示旧单台模式） */
  get playerGarageBlueprints(): readonly UnitBlueprint[] {
    return this.playerGarageLineup;
  }

  /** 当前已上场的车库序号（0-based） */
  get playerGarageActiveIndex(): number {
    return this.playerGarageIndex;
  }

  /** 玩家是否已耗尽整车库且没有可复活坦克（进入观战模式的判定） */
  get playerEliminated(): boolean {
    return (
      this.playerGarageLineup.length > 0 &&
      !this.player.alive &&
      !this.playerGarageChoicePending &&
      this.playerGarageIndex >= this.playerGarageLineup.length - 1
    );
  }

  /** 兼容 / 调试：第一台敌方单位 */
  get enemyUnit(): BattleUnit {
    return this.firstEnemyUnit();
  }

  /** 按单位键查询（不存在时抛错，避免静默走错单位） */
  unitByKey(key: TankKey): BattleUnit {
    const unit = this.unitIndex.get(key);
    if (!unit) throw new Error(`未知战斗单位：${key}`);
    return unit;
  }

  /** 查找单位；不存在返回 undefined */
  findUnit(key: TankKey): BattleUnit | undefined {
    return this.unitIndex.get(key);
  }

  /** 某阵营全部存活单位 */
  aliveUnitsOf(side: BattleSide): BattleUnit[] {
    return this.units.filter((unit) => unit.side === side && unit.tank.alive);
  }

  private firstEnemyUnit(): BattleUnit {
    const unit = this.units.find((candidate) => candidate.side === 'enemy');
    if (!unit) throw new Error('战场缺少敌方单位');
    return unit;
  }

  private addUnit(
    key: TankKey,
    side: BattleSide,
    isPlayer: boolean,
    blueprint: UnitBlueprint,
    spawn: { x: number; y: number; faceAngle: number },
    tactic: string | null,
    difficulty: BotDifficultyId | null,
    neuralStyle: NeuralStyleId | null = null,
  ): BattleUnit {
    const tank = createTankRuntime(key, blueprint);
    const sim = createVehicleSimState(spawn.x, spawn.y, tank.turrets.map((t) => t.slotIndex));
    resetTankState(tank, sim, { x: spawn.x, y: spawn.y }, spawn.faceAngle);
    const unit: BattleUnit = {
      key,
      side,
      isPlayer,
      tank,
      sim,
      hullDyn: hullDynamicsOf(tank),
      platformDyn: platformDynamicsOf(tank),
      spawn: { x: spawn.x, y: spawn.y },
      face: spawn.faceAngle,
      aimPoint: null,
      bot: (() => {
        if (!difficulty) return null;
        const teamIndex =
          side === 'player'
            ? this.units.filter((u) => u.side === 'player').length
            : this.units.filter((u) => u.side === 'enemy').length;
        const seed = [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0) * 0.37;
        if (neuralStyle) {
          return new NeuralBotController({
            style: neuralStyle,
            difficulty,
            teamIndex,
            side,
            seed,
            ...(this.neuralStore ? { store: this.neuralStore } : {}),
          });
        }
        if (!tactic) return null;
        return new BotController({ tactic, difficulty, teamIndex, seed });
      })(),
      botDecision: null,
    };
    this.units.push(unit);
    this.unitIndex.set(key, unit);
    return unit;
  }

  /** 某阵营第 index 个单位的出生点：主出生点 + 城内停车位 / 出生点侧向偏移 */
  private spawnForUnit(side: BattleSide, index: number, count: number): { x: number; y: number; faceAngle: number } {
    const main = this.baseBattle.getSpawn(side);
    if (count <= 1) return { x: main.x, y: main.y, faceAngle: main.faceAngle };
    if (this.baseBattle.active) {
      if (index === 0) return { x: main.x, y: main.y, faceAngle: main.faceAngle };
      const placement = this.baseBattle.placements[side];
      const order = [4, 0, 1, 3, 2];
      const slot = BASE_PARKING_SLOTS[order[index % order.length]!] ?? BASE_PARKING_SLOTS[2]!;
      const p = baseLocalToWorld(placement, slot.u, slot.v);
      return { x: p.x, y: p.y, faceAngle: main.faceAngle };
    }
    const lateral = main.faceAngle + Math.PI / 2;
    const offset = (index - (count - 1) / 2) * 3.2;
    return {
      x: main.x + Math.cos(lateral) * offset,
      y: main.y + Math.sin(lateral) * offset,
      faceAngle: main.faceAngle,
    };
  }

  /** 替换某个单位的坦克蓝图并回到出生点满状态（车库补车 / 切配装共用） */
  private deployUnitBlueprint(unit: BattleUnit, blueprint: UnitBlueprint, preserveStarLevel: boolean): void {
    const starLevel = preserveStarLevel ? unit.tank.starLevel : 0;
    const tank = createTankRuntime(unit.key, blueprint);
    if (preserveStarLevel) applyTankStarLevel(tank, starLevel);
    const sim = createVehicleSimState(unit.spawn.x, unit.spawn.y, tank.turrets.map((t) => t.slotIndex));
    resetTankState(tank, sim, unit.spawn, unit.face);
    unit.tank = tank;
    unit.sim = sim;
    unit.hullDyn = hullDynamicsOf(tank);
    unit.platformDyn = platformDynamicsOf(tank);
    unit.aimPoint = null;
    unit.botDecision = null;
  }

  /** 战斗准备阶段选择新车库 / 首台坦克：重排整场车库队列并部署第 1 台 */
  setPlayerGarage(lineup: UnitBlueprint[], startIndex = 0): void {
    this.playerGarageLineup = reorderLineupForStart(lineup, startIndex);
    this.playerGarageIndex = 0;
    this.playerGarageChoicePending = false;
    if (this.playerGarageLineup.length > 0) {
      this.deployUnitBlueprint(this.playerUnit, this.playerGarageLineup[0]!, false);
    }
  }

  /**
   * 玩家复活选择：从当前队列的剩余坦克中选一台（index 为 available 列表序号）。
   * 选中车排到剩余队列首位并立即部署。
   */
  choosePlayerGarageTank(availableIndex: number): void {
    if (!this.playerGarageChoicePending) return;
    const start = this.playerGarageIndex + 1;
    if (start >= this.playerGarageLineup.length) return;
    const remaining = this.playerGarageLineup.slice(start);
    const index = Math.min(remaining.length - 1, Math.max(0, Math.floor(availableIndex)));
    const [picked] = remaining.splice(index, 1);
    if (!picked) return;
    this.playerGarageLineup = [...this.playerGarageLineup.slice(0, start), picked, ...remaining];
    this.playerGarageIndex = start;
    this.playerGarageChoicePending = false;
    this.deployUnitBlueprint(this.playerUnit, picked, false);
    this.events.push({
      type: 'respawn',
      owner: 'player',
      x: this.playerUnit.spawn.x,
      y: this.playerUnit.spawn.y,
      garageIndex: start,
      garageTotal: this.playerGarageLineup.length,
      blueprintName: picked.name,
    });
  }

  /** 玩家单位重新组装（换底盘 / 换武器）：回到出生点满状态，星阶在本局内保留 */
  setPlayerBlueprint(blueprint: UnitBlueprint): void {
    this.deployUnitBlueprint(this.playerUnit, blueprint, true);
  }

  /**
   * 玩家托管：把本机玩家单位交给 AI 控制（退出游戏时保持整局继续）。
   * AI 接管后仍复用正式 BotController；关闭托管时立即交还键鼠控制。
   */
  setPlayerAutopilot(enabled: boolean): void {
    this.playerAutopilotActive = enabled;
    const unit = this.playerUnit;
    if (enabled) {
      this.ensurePlayerBot();
      return;
    }
    if (!this.playerAutoAimActive) {
      unit.bot = null;
      unit.botDecision = null;
      unit.aimPoint = null;
    }
  }

  /** 玩家单位当前是否由 AI 全权托管 */
  get playerAutopilot(): boolean {
    return this.playerAutopilotActive;
  }

  /** 联机对手离开：敌方单位改由本地 AI 继续作战，保证对局不中断 */
  setEnemyAutopilot(enabled: boolean): void {
    this.enemyAutopilotActive = enabled;
    const unit = this.enemyUnit;
    if (!enabled) {
      unit.bot = null;
      unit.botDecision = null;
      unit.aimPoint = null;
      return;
    }
    if (unit.bot) return;
    unit.bot = new BotController({
      tactic: defaultTacticForDifficulty('normal'),
      difficulty: 'normal',
      teamIndex: 1,
      seed: 11.7,
    });
    unit.botDecision = null;
  }

  /** 敌方当前是否由 AI 接管 */
  get enemyAutopilot(): boolean {
    return this.enemyAutopilotActive;
  }

  /**
   * 玩家自动瞄准：复用正式 BotController 的目标选择 / 提前量计算，
   * 但只取它的 aimPoint，玩家仍保留 WASD 驾驶和开火控制。
   */
  setPlayerAutoAim(enabled: boolean): void {
    this.playerAutoAimActive = enabled;
    const unit = this.playerUnit;
    if (enabled) {
      this.ensurePlayerBot();
      return;
    }
    if (!this.playerAutopilotActive) {
      unit.bot = null;
      unit.botDecision = null;
      unit.aimPoint = null;
    }
  }

  /** 玩家自动瞄准是否开启 */
  get playerAutoAim(): boolean {
    return this.playerAutoAimActive;
  }

  /** 创建 / 复用玩家单位上的 AI 控制器（自动瞄准与全权托管共用） */
  private ensurePlayerBot(): void {
    const unit = this.playerUnit;
    if (unit.bot) return;
    unit.bot = new BotController({
      tactic: defaultTacticForDifficulty('normal'),
      difficulty: 'normal',
      teamIndex: 0,
      seed: 7.3,
    });
    unit.botDecision = null;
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
    this.matchEnded = false;
    this.neuralEpisodeSettled = false;
    this.stars.reset();
    this.focusTarget = { player: null, enemy: null };
    // 车库制：整局重开回到车库第 1 台
    this.playerGarageChoicePending = false;
    if (this.playerGarageLineup.length > 0) {
      this.playerGarageIndex = 0;
      this.deployUnitBlueprint(this.playerUnit, this.playerGarageLineup[0]!, false);
    }
    for (const unit of this.units) {
      // 恢复完整组装（含可能已被打掉的转盘探测器），再重置车辆状态与动力学
      unit.tank.assembled = assembleUnit(unit.tank.blueprint);
      clearTankStars(unit.tank);
      resetTankState(unit.tank, unit.sim, unit.spawn, unit.face);
      this.syncTankDynamics(unit.key);
      unit.aimPoint = null;
      unit.botDecision = null;
      if (unit.bot instanceof NeuralBotController) unit.bot.resetEpisode();
      else unit.bot?.reset();
    }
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
    if (!this.matchEnded && this.simTime >= MATCH_DRAW_TIME) {
      this.matchEnded = true;
      // 超时判平必须让基地战斗进入终局，否则终局界面不触发、战场也不会冻结
      this.baseBattle.declareDraw();
      this.events.push({ type: 'victory', winner: null });
      this.settleNeuralEpisode(null);
      return;
    }

    this.stepStarTimers();
    this.stepRespawns();
    this.updateFocusTargets();
    this.updateBotDecisions(dt);
    this.stepUnitHulls(dt, input);
    this.stepDetectors(dt, input);
    this.stepStars();
    for (const unit of this.units) {
      const remoteControlled =
        input.enemyControlled === true && unit.key === 'enemy' && !this.enemyAutopilotActive;
      const isPlayer = unit.isPlayer;
      const wantsFire = isPlayer && !this.playerAutopilotActive
        ? () => input.fireHeld && unit.tank.alive
        : remoteControlled
          ? () => input.enemyFireHeld === true
          : (turret: TurretRuntime, ts: TurretSimState) =>
              unit.bot ? this.botWantsFire(unit, turret, ts) : this.legacyWantsFire(unit, input, ts);
      const wantsCharge = isPlayer && !this.playerAutopilotActive
        ? () => input.chargeHeld === true && unit.tank.alive
        : remoteControlled
          ? () => input.enemyChargeHeld === true
          : (turret: TurretRuntime, ts: TurretSimState) =>
              unit.bot ? this.botWantsCharge(unit, turret, ts) : this.legacyWantsCharge(unit, input, ts);
      this.stepTankWeapons(unit.tank, unit.sim, dt, wantsFire, wantsCharge, unit.aimPoint);
    }
    this.stepBaseTurrets(dt);
    this.stepShells(dt);
  }

  /** 计算双方各自的团队集火目标（仅对开启 focusFire 的 AI 生效） */
  private updateFocusTargets(): void {
    for (const side of ['player', 'enemy'] as const) {
      const mates = this.units.filter((unit) => unit.side === side && unit.tank.alive);
      const enemies = this.units.filter((unit) => unit.side !== side && unit.tank.alive);
      const focusTactics = mates.filter((unit) => unit.bot?.tactic.focusFire === true);
      if (focusTactics.length === 0 || enemies.length === 0) {
        this.focusTarget[side] = null;
        continue;
      }
      const wantsWeak = focusTactics.some((unit) => unit.bot?.tactic.targetPriority === 'lowest-hp');
      let best: BattleUnit | null = null;
      if (wantsWeak) {
        let bestHp = Number.POSITIVE_INFINITY;
        for (const enemy of enemies) {
          const hp = enemy.tank.life.hp;
          if (hp < bestHp - 1e-6) {
            bestHp = hp;
            best = enemy;
          }
        }
      } else {
        const cx = mates.reduce((sum, unit) => sum + unit.sim.x, 0) / mates.length;
        const cy = mates.reduce((sum, unit) => sum + unit.sim.y, 0) / mates.length;
        let bestD = Number.POSITIVE_INFINITY;
        for (const enemy of enemies) {
          const d = Math.hypot(enemy.sim.x - cx, enemy.sim.y - cy);
          if (d < bestD) {
            bestD = d;
            best = enemy;
          }
        }
      }
      this.focusTarget[side] = best?.key ?? null;
    }
  }

  /** 为全部 AI 单位生成本帧决策（两阶段更新的第一阶段） */
  private updateBotDecisions(dt: number): void {
    for (const unit of this.units) {
      if (!unit.bot) continue;
      if (!unit.tank.alive) {
        unit.botDecision = null;
        continue;
      }
      const tank = unit.tank;
      const leadSlot = tank.turrets[0]?.slotIndex ?? 0;
      const self: BotSelfSnapshot = {
        key: unit.key,
        side: unit.side,
        x: unit.sim.x,
        y: unit.sim.y,
        hullAngle: unit.sim.hullAngle,
        hullV: unit.sim.hullV,
        pivot: turretPivotWorld(tank, unit.sim, leadSlot),
        hp: tank.life.hp,
        maxHp: tank.life.maxHp,
        alive: tank.alive,
        turrets: tank.turrets.map((turret) => ({
          weapon: turret.weapon,
          chargeAmmo: tank.chargeAmmo,
          chargeCooldown: tank.chargeCooldown,
          chargeActive: tank.chargeActive,

        })),
      };
      const snapshots: BotUnitSnapshot[] = this.units.map((candidate) => ({
        key: candidate.key,
        side: candidate.side,
        x: candidate.sim.x,
        y: candidate.sim.y,
        hullAngle: candidate.sim.hullAngle,
        hullV: candidate.sim.hullV,
        hp: candidate.tank.life.hp,
        maxHp: candidate.tank.life.maxHp,
        alive: candidate.tank.alive,
      }));
      const ownBase = this.baseBattle.active ? this.baseBattle.placements[unit.side].center : null;
      const enemyBase = this.baseBattle.active
        ? this.baseBattle.placements[unit.side === 'player' ? 'enemy' : 'player'].center
        : null;
      const world: BotWorldSnapshot = {
        map: this.map,
        baseBattle: this.baseBattle,
        stars: this.stars,
        simTime: this.simTime,
        self,
        units: snapshots,
        focusTargetKey: this.focusTarget[unit.side],
        home: unit.spawn,
        enemyBaseCenter: enemyBase,
        ownBaseCenter: ownBase,
        assaultPhase: this.baseBattle.inAssaultPhase,
      };
      unit.botDecision = unit.bot.update(dt, world);
      unit.aimPoint = unit.botDecision.aimPoint;
    }
  }

  /** 最近的敌对单位位置（无 AI 控制器的测试 / 旧行为兜底） */
  private nearestOpponentPoint(unit: BattleUnit): Point | null {
    let best: Point | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const other of this.units) {
      if (other.side === unit.side || !other.tank.alive) continue;
      const d = Math.hypot(other.sim.x - unit.sim.x, other.sim.y - unit.sim.y);
      if (d < bestDist) {
        bestDist = d;
        best = { x: other.sim.x, y: other.sim.y };
      }
    }
    return best;
  }

  /** 全部单位车体推进：玩家用键鼠输入，AI 用控制器决策（第二阶段统一推进） */
  private stepUnitHulls(dt: number, input: StepInput): void {
    for (const unit of this.units) {
      const tank = unit.tank;
      if (!tank.alive) {
        unit.aimPoint = null;
        tank.chargeLock = null;
        continue;
      }
      if (unit.isPlayer && !this.playerAutopilotActive) {
        this.stepPlayerHull(dt, input);
        continue;
      }
      // 联机模式：敌方由远程玩家驾驶，使用远程输入而不是本地 AI
      if (input.enemyControlled === true && unit.key === 'enemy' && !this.enemyAutopilotActive) {
        unit.aimPoint = input.enemyMouseAim ?? null;
        const remoteLock = this.refreshChargeLock(tank);
        if (remoteLock) unit.aimPoint = { x: remoteLock.x, y: remoteLock.y };
        stepVehicle(unit.sim, {
          dt,
          hullMode: 'wasd',
          turretMode: 'mouse',
          hull: unit.hullDyn,
          moveSpeedScale: tank.chargeActive ? TURRET_CHARGE_MOVE_DEBUFF : 1,
          turretSlots: [unit.platformDyn],
          platform: unit.platformDyn,
          trackGauge: TRACK_GAUGE,
          chassisIntent: input.enemyChassisIntent ?? ZERO_INTENT,
          turretKeyTurn: 0,
          mouseAim: unit.aimPoint,
          turretPivot: (slotIndex) => turretPivotWorld(tank, unit.sim, slotIndex),
          bounds: innerBoundsOf(this.map),
          obstacles: [],
          hullRadius: HULL_RADIUS,
        });
        this.resolveTankWalls(unit.key);
        if (isLethalAtPoint(this.map, unit.sim.x, unit.sim.y)) {
          this.events.push({ type: 'lethal', owner: unit.key, x: unit.sim.x, y: unit.sim.y });
          this.explodeTank(unit.key);
        }
        continue;
      }
      // AI 单位若因碰撞 / 上一帧残留在致命地形内，先回到最近的安全可通行点
      if (unit.bot && isLethalAtPoint(this.map, unit.sim.x, unit.sim.y)) {
        const safe = findNearestPassablePoint(this.map, { x: unit.sim.x, y: unit.sim.y });
        unit.sim.x = safe.x;
        unit.sim.y = safe.y;
        unit.sim.hullV = 0;
        unit.sim.hullOmega = 0;
        unit.sim.leftTrackV = 0;
        unit.sim.rightTrackV = 0;
      }
      const decision = unit.botDecision;
      // 无 AI 控制器的单位保持旧行为：车体不动，但炮塔自动瞄准最近的敌对单位（供平衡 / 回归测试）
      let aimPoint: Point | null = decision?.aimPoint ?? null;
      if (!unit.bot) aimPoint = this.nearestOpponentPoint(unit);
      unit.aimPoint = aimPoint;
      const lock = this.refreshChargeLock(tank);
      if (lock) unit.aimPoint = { x: lock.x, y: lock.y };
      const prevX = unit.sim.x;
      const prevY = unit.sim.y;
      stepVehicle(unit.sim, {
        dt,
        hullMode: 'wasd',
        turretMode: 'mouse',
        hull: unit.hullDyn,
        moveSpeedScale: tank.chargeActive ? TURRET_CHARGE_MOVE_DEBUFF : 1,
        turretSlots: [unit.platformDyn],
        platform: unit.platformDyn,
        trackGauge: TRACK_GAUGE,
        chassisIntent: decision?.intent ?? ZERO_INTENT,
        turretKeyTurn: 0,
        mouseAim: unit.aimPoint,
        turretPivot: (slotIndex) => turretPivotWorld(tank, unit.sim, slotIndex),
        bounds: innerBoundsOf(this.map),
        obstacles: [],
        hullRadius: HULL_RADIUS,
      });
      // 旧行为兜底：无 AI 控制器的测试单位不做墙体推挤 / 致命地形结算（保持测试摆位）
      if (!unit.bot) continue;
      this.resolveTankWalls(unit.key);
      if (isLethalAtPoint(this.map, unit.sim.x, unit.sim.y)) {
        // AI 防溺水安全网：机器人不得因为转向弧线 / 惯性驶入河流或岩浆。
        // 恢复到本帧起点并清空速度，下一帧重新规划路线（玩家/远程玩家仍按原规则爆炸）。
        unit.sim.x = prevX;
        unit.sim.y = prevY;
        unit.sim.hullV = 0;
        unit.sim.hullOmega = 0;
        unit.sim.leftTrackV = 0;
        unit.sim.rightTrackV = 0;
        continue;
      }
      const avgTrack = (Math.abs(unit.sim.leftTrackV) + Math.abs(unit.sim.rightTrackV)) / 2;
      const dir = unit.sim.leftTrackV + unit.sim.rightTrackV >= 0 ? 1 : -1;
      tank.motionPhase += avgTrack * dt * dir;
    }
    this.separateTanks();
  }

  /* ───── 星阶：刷新 / 拾取 / 溢出 ───── */

  /** 推进星辉超载与团队转移窗口的计时（超时自动把溢出星转为超载） */
  private stepStarTimers(): void {
    for (const unit of this.units) {
      const tank = unit.tank;
      if (tank.overdriveActive && this.simTime >= tank.overdriveUntil) {
        tank.overdriveActive = false;
        tank.overdriveUntil = 0;
        this.syncTankDynamics(unit.key);
      }
      if (tank.pendingOverflowStars > 0 && this.simTime >= tank.pendingOverflowUntil) {
        tank.pendingOverflowStars = 0;
        tank.pendingOverflowUntil = 0;
        this.startOverdrive(unit.key, tank);
      }
    }
  }

  /** 推进星场刷新与拾取结算：拾取按最近距离竞争，同一帧可多车各拿一颗不同的星 */
  private stepStars(): void {
    for (const ev of this.stars.step(this.simTime)) {
      if (ev.type === 'starSpawn') {
        this.events.push({
          type: 'starSpawn',
          starId: ev.pickup.id,
          x: ev.pickup.x,
          y: ev.pickup.y,
          pair: ev.pickup.pair,
        });
      } else {
        this.events.push({ type: 'starExpire', starId: ev.pickup.id, x: ev.pickup.x, y: ev.pickup.y });
      }
    }
    const picks = this.stars.collectAll(
      this.simTime,
      this.units.map((unit) => ({ id: unit.key, x: unit.sim.x, y: unit.sim.y, alive: unit.tank.alive })),
    );
    for (const pick of picks) {
      if (!this.findUnit(pick.ownerId)) continue;
      this.acquireStar(pick.ownerId, pick.pickup);
    }
  }

  /** 拾取一颗星：未满 3 星 → 永久 +1 星阶；满 3 星 → 进入溢出流程 */
  private acquireStar(key: TankKey, pickup: StarPickup): void {
    const tank = this.unitByKey(key).tank;
    const overflow = tank.starLevel >= STAR_MAX_LEVEL;
    if (overflow) {
      this.grantOverflowStar(key, tank);
    } else {
      applyTankStarLevel(tank, tank.starLevel + 1);
      this.syncTankDynamics(key);
    }
    this.events.push({
      type: 'starPickup',
      owner: key,
      starId: pickup.id,
      x: pickup.x,
      y: pickup.y,
      level: tank.starLevel,
      overflow,
    });
  }

  /**
   * 满星溢出：
   * - 单人 / 1v1：直接转为 30s 星辉超载；
   * - 团队模式：先进入 20s 待转移窗口，窗口结束自动转为超载
   *   （或由 transferOverflowStar 转给队友）。
   */
  private grantOverflowStar(key: TankKey, tank: TankRuntime): void {
    if (this.starTeamMode) {
      tank.pendingOverflowStars += 1;
      tank.pendingOverflowUntil = this.simTime + STAR_RULES.overflowTransferWindow;
      return;
    }
    this.startOverdrive(key, tank);
  }

  /** 启动 / 刷新星辉超载（重复拾取只刷新持续时间，不叠加倍率） */
  private startOverdrive(key: TankKey, tank: TankRuntime): void {
    tank.overdriveUntil = this.simTime + STAR_RULES.overdriveDuration;
    tank.overdriveActive = true;
    this.syncTankDynamics(key);
    const unit = this.unitByKey(key);
    this.events.push({
      type: 'starOverdrive',
      owner: key,
      x: unit.sim.x,
      y: unit.sim.y,
      duration: STAR_RULES.overdriveDuration,
    });
  }

  /**
   * 团队模式：把 from 的一颗待转移溢出星转给队友 to。
   * 成功条件：starAllies[from] === to，且 from 正处在转移窗口内。
   */
  transferOverflowStar(from: TankKey, to: TankKey): boolean {
    if (from === to) return false;
    if (this.starAllies[from] !== to) return false;
    const holderUnit = this.findUnit(from);
    const targetUnit = this.findUnit(to);
    if (!holderUnit || !targetUnit) return false;
    const holder = holderUnit.tank;
    const target = targetUnit.tank;
    if (holder.pendingOverflowStars <= 0) return false;
    if (this.simTime > holder.pendingOverflowUntil) return false;
    if (!target.alive) return false;

    holder.pendingOverflowStars -= 1;
    if (holder.pendingOverflowStars === 0) holder.pendingOverflowUntil = 0;

    if (target.starLevel < STAR_MAX_LEVEL) {
      applyTankStarLevel(target, target.starLevel + 1);
      this.syncTankDynamics(to);
    } else {
      this.startOverdrive(to, target);
    }
    this.events.push({
      type: 'starTransfer',
      from,
      to,
      x: targetUnit.sim.x,
      y: targetUnit.sim.y,
      level: target.starLevel,
    });
    return true;
  }

  /** 胜负结算：让所有神经网络 AI 用 +1 / -1 / 0 的结局奖励更新自己的策略并持久化 */
  private settleNeuralEpisode(winner: BattleSide | null): void {
    if (this.neuralEpisodeSettled) return;
    this.neuralEpisodeSettled = true;
    for (const unit of this.units) {
      if (unit.bot instanceof NeuralBotController) unit.bot.finishEpisode(winner);
    }
  }

  /** 推进双方基地全部防御炮塔，把开火炮弹并入既有弹道系统（与坦克炮弹同口径飞行 / 撞墙 / 命中） */
  private stepBaseTurrets(dt: number): void {
    const targets: BaseTurretTarget[] = this.units
      .filter((unit) => unit.tank.alive)
      .map((unit) => ({
        id: unit.key,
        side: unit.side,
        x: unit.sim.x,
        y: unit.sim.y,
        alive: true,
      }));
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
        this.settleNeuralEpisode(battle.winner);
        this.shells = [];
      }
    }
    for (const s of shots) {
      this.shells.push({
        ownerKey: s.ownerSide,
        ownerSide: s.ownerSide,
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
    const unit = this.findUnit(key);
    if (!unit) return;
    unit.hullDyn = hullDynamicsOf(unit.tank);
    unit.platformDyn = platformDynamicsOf(unit.tank);
  }

  /**
   * 步进全部转盘探测器（src/turret/detector.ts）：
   * 探测原点与朝向随共用转盘；目标 = 全部敌对单位 + 敌方基地 + 星道具。
   */
  private stepDetectors(dt: number, input: StepInput): void {
    for (const unit of this.units) {
      const tank = unit.tank;
      const sim = unit.sim;
      const det = tank.detector;
      if (!det) continue;
      if (!tank.alive) {
        det.frame = null;
        tank.chargeLock = null;
        continue;
      }
      const platform: DetectorPlatform = {
        x: sim.x,
        y: sim.y,
        angle: sim.turrets[0]?.angle ?? sim.hullAngle,
        ownerSide: unit.side,
      };
      const targets: DetectorTarget[] = [];
      for (const other of this.units) {
        if (other.key === unit.key || !other.tank.alive) continue;
        targets.push({
          id: `${other.key}-tank`,
          category: 'vehicle',
          side: other.side,
          x: other.sim.x,
          y: other.sim.y,
          heading: other.sim.hullAngle,
          turretHeading: other.sim.turrets[0]?.angle ?? other.sim.hullAngle,
          alive: true,
        });
      }
      const enemySide: BaseSide = unit.side === 'player' ? 'enemy' : 'player';
      if (this.baseBattle.active && this.baseBattle.bases[enemySide].alive) {
        const center = this.baseBattle.placements[enemySide].center;
        targets.push({
          id: `${enemySide}-base`,
          category: 'base',
          side: enemySide,
          x: center.x,
          y: center.y,
          heading: 0,
          alive: true,
        });
      }
      for (const pickup of this.stars.activePickups) {
        targets.push({
          id: `star:${pickup.id}`,
          category: 'star',
          x: pickup.x,
          y: pickup.y,
          heading: 0,
          alive: true,
        });
      }
      const held = unit.isPlayer
        ? input.detectorHeld === true
        : unit.botDecision?.wantsDetector === true || input.enemyDetectorHeld === true;
      det.frame = stepDetector(det.state, det.spec, platform, targets, this.map, dt, held);
    }
  }

  /* ───────────── 蓄力锁定（探测器 → 蓄力自瞄） ───────────── */

  /**
   * 刷新某坦克的蓄力锁定（探测器接触 → 蓄力瞄准点）：
   * - 只有“存活 + 正在蓄力 + 探测器完好”时尝试；
   * - selectChargeLock 按探测器种类挑选新鲜车辆接触：
   *   红外无 IFF 锁 unknown 车辆、雷达只锁 enemy；
   *   星 / 基地接触永不参与锁定；
   * - 结果同步写入 tank.chargeLock（供渲染 / HUD / 调试读取），返回锁定点（null = 无锁定）。
   */
  private refreshChargeLock(tank: TankRuntime): ChargeLockResult | null {
    const det = tank.detector;
    const lock =
      tank.alive && tank.chargeActive && det && isDetectorOperational(det.state)
        ? selectChargeLock(det.frame)
        : null;
    tank.chargeLock = lock;
    return lock;
  }

  /* ───────────── 玩家炮台微自动吸附 ───────────── */

  /**
   * 玩家某炮位在给定鼠标瞄准点下的微自动吸附结果（供渲染瞄准线与吸附提示，与实际步进同一套公式）。
   * 鼠标不在场地内返回 null；敌方阵亡或炮塔枢轴到敌方中心被墙体遮挡时返回原瞄准点且 active=false。
   */
  playerAssistedAim(_slotIndex: number, mouseAim: Point | null): TurretAimAssistResult | null {
    if (!mouseAim) return null;
    if (!this.player.alive) return applyTurretAimAssist(mouseAim, null, DEFAULT_TURRET_AIM_ASSIST);
    const playerUnit = this.playerUnit;
    const leadSlot = playerUnit.tank.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(playerUnit.tank, playerUnit.sim, leadSlot);
    return this.assistAimFromPivot(pivot, mouseAim);
  }

  /** 以炮塔枢轴为基准计算吸附后的瞄准点：对最近的存活且弹道无遮挡的敌方单位生效 */
  private assistAimFromPivot(pivot: Point, mouseAim: Point): TurretAimAssistResult {
    let target: Point | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const unit of this.units) {
      if (unit.side !== 'enemy' || !unit.tank.alive) continue;
      const d = Math.hypot(unit.sim.x - pivot.x, unit.sim.y - pivot.y);
      if (d >= bestDist) continue;
      // 炮口到敌方中心被墙体截断时不吸附（己方基地城墙不挡己方炮弹）
      if (raycastBulletWallDistance(this.map, pivot.x, pivot.y, unit.sim.x, unit.sim.y, 'player') === null) {
        target = { x: unit.sim.x, y: unit.sim.y };
        bestDist = d;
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
    return this.findUnit(key)?.aimPoint ?? null;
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
    const unit = this.findUnit(key);
    if (!unit) return 0;
    const tank = unit.tank;
    const sim = unit.sim;
    const ts = sim.turrets.find((t) => t.slotIndex === slotIndex);
    if (!ts) return sim.turrets[0]?.angle ?? sim.hullAngle;
    const turret = tank.turrets.find((t) => t.slotIndex === slotIndex);
    if (!turret) return ts.angle;
    return this.turretFiringAngle(tank, sim, turret, ts, this.aimPointOf(key));
  }

  /* ───────────── 车体运动 ───────────── */

  private stepPlayerHull(dt: number, input: StepInput): void {
    const unit = this.playerUnit;
    const tank = unit.tank;
    const sim = unit.sim;
    if (!tank.alive) {
      unit.aimPoint = null;
      tank.chargeLock = null;
      return;
    }
    unit.aimPoint = null;
    // 自动瞄准：优先复用 AI 控制器的目标点；AI 暂未锁定时回退到最近的敌方单位
    const autoAimPoint = this.playerAutoAimActive
      ? unit.botDecision?.aimPoint ?? this.nearestOpponentPoint(unit)
      : null;

    stepVehicle(sim, {
      dt,
      hullMode: 'wasd',
      turretMode: 'mouse',
      hull: unit.hullDyn,
      moveSpeedScale: tank.chargeActive ? TURRET_CHARGE_MOVE_DEBUFF : 1,
      turretSlots: [unit.platformDyn],
      platform: unit.platformDyn,
      trackGauge: TRACK_GAUGE,
      chassisIntent: input.chassisIntent,
      turretKeyTurn: 0,
      mouseAim: autoAimPoint ?? input.mouseAim,
      resolveMouseAim: (_slotIndex, pivot) => {
        // 蓄力锁定：蓄力中且探测器有新鲜车辆接触 → 自瞄锁定点优先于鼠标点
        const lock = this.refreshChargeLock(tank);
        if (lock) {
          unit.aimPoint = { x: lock.x, y: lock.y };
          return unit.aimPoint;
        }
        const target = autoAimPoint ?? input.mouseAim;
        if (!target) return null;
        const aim = this.assistAimFromPivot(pivot, target);
        unit.aimPoint = aim;
        return aim;
      },
      turretPivot: (slotIndex) => turretPivotWorld(tank, sim, slotIndex),
      bounds: innerBoundsOf(this.map),
      obstacles: [],
      hullRadius: HULL_RADIUS,
    });

    this.resolveTankWalls(unit.key);

    if (isLethalAtPoint(this.map, sim.x, sim.y)) {
      this.events.push({ type: 'lethal', owner: unit.key, x: sim.x, y: sim.y });
      this.explodeTank(unit.key);
      return;
    }

    const avgTrack = (Math.abs(sim.leftTrackV) + Math.abs(sim.rightTrackV)) / 2;
    const dir = sim.leftTrackV + sim.rightTrackV >= 0 ? 1 : -1;
    tank.motionPhase += avgTrack * dt * dir;
  }

  /** 车体与地图墙体 / 基地核心的碰撞解算（己方基地城墙不阻挡己方坦克） */
  private resolveTankWalls(key: TankKey): void {
    const unit = this.unitByKey(key);
    const sim = unit.sim;
    const res = resolveHullAgainstMap(this.map, sim.x, sim.y, HULL_RADIUS, unit.side);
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

  /** 多车互相碰撞分离：任何两个存活单位都保持最小间距（双向推开） */
  private separateTanks(): void {
    const alive = this.units.filter((unit) => unit.tank.alive);
    for (let i = 0; i < alive.length; i += 1) {
      for (let j = i + 1; j < alive.length; j += 1) {
        const a = alive[i]!;
        const b = alive[j]!;
        const dx = b.sim.x - a.sim.x;
        const dy = b.sim.y - a.sim.y;
        const d = Math.hypot(dx, dy);
        if (d >= TANK_MIN_DISTANCE) continue;
        const push = (TANK_MIN_DISTANCE - d) / 2;
        if (d < 1e-4) {
          a.sim.x -= TANK_MIN_DISTANCE / 2;
          b.sim.x += TANK_MIN_DISTANCE / 2;
        } else {
          a.sim.x -= (dx / d) * push;
          a.sim.y -= (dy / d) * push;
          b.sim.x += (dx / d) * push;
          b.sim.y += (dy / d) * push;
        }
        this.resolveTankWalls(a.key);
        this.resolveTankWalls(b.key);
      }
    }
  }

  /* ───────────── 武器开火 / 换弹 / 机械反馈 ───────────── */

  private stepTankWeapons(
    tank: TankRuntime,
    sim: VehicleSimState,
    dt: number,
    wantsFire: (turret: TurretRuntime, ts: TurretSimState) => boolean,
    wantsCharge: (turret: TurretRuntime, ts: TurretSimState) => boolean,
    aimPoint: Point | null,
  ): void {
    // 星阶 / 星辉超载：缩短装填与射击间隔
    // （不影响单发伤害与穿深，避免跨过穿深阈值）
    const cadence = starReloadMultiplier(tank.starLevel, tank.overdriveActive);

    // 0. 炮台平台蓄力：共享弹库 / 共享冷却 / 所有武器同帧齐射
    // 蓄力锁定：蓄力中若探测器有新鲜车辆接触，齐射基准射向使用锁定点
    // （副武器汇聚同口径）
    const chargeLock = this.refreshChargeLock(tank);
    const chargeAimPoint = chargeLock ? { x: chargeLock.x, y: chargeLock.y } : aimPoint;
    this.stepTankCharge(tank, sim, dt, wantsCharge, cadence, chargeAimPoint);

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
          // 换弹完成事件：表现层据此做上膛顿挫（轻微镜头 / 准星回弹），不影响任何战斗数值
          if (turret.weapon) {
            this.events.push({
              type: 'reloadEnd',
              owner: tank.key,
              slotIndex: turret.slotIndex,
              weaponId: turret.weapon.id,
            });
          }
        }
      } else if (turret.cooldown > EPS) {
        turret.cooldown = Math.max(0, turret.cooldown - dt);
        if (turret.cooldown <= EPS) turret.cooldown = 0;
      }

      // 2. 开炮机械反馈（后坐 / 供弹轮 / 抛壳 / 炮口焰）
      if (turret.feedback && turret.weapon) {
        const w = turret.weapon;
        const reloading = turret.reloadLeft > EPS;
        const effectiveReload = Math.max(0.05, w.reloadTime * cadence);
        turret.feedback.setReloadState({
          active: reloading,
          progress: reloading ? Math.min(1, Math.max(0, 1 - turret.reloadLeft / effectiveReload)) : 1,
        });
        turret.fireState = turret.feedback.update(dt);
      }

      // 3. 平台蓄力期间所有武器停火，等待统一齐射
      if (tank.chargeActive) continue;

      // 4. 普通开火判定（点射使用普通弹匣，与蓄力弹库完全分开）
      if (!tank.alive || !turret.weapon || !ts) continue;
      if (turret.reloadLeft > EPS || turret.cooldown > EPS || turret.ammo <= 0) continue;
      if (!wantsFire(turret, ts)) continue;
      this.fireOrdinaryShot(tank, sim, turret, ts, aimPoint, cadence);
    }
  }

  /** 平台蓄力可用炮塔列表（装有武器且配置了蓄力参数） */
  private chargeTurretsOf(
    tank: TankRuntime,
    sim: VehicleSimState,
  ): Array<{ turret: TurretRuntime; ts: TurretSimState }> {
    const out: Array<{ turret: TurretRuntime; ts: TurretSimState }> = [];
    for (const turret of tank.turrets) {
      if (!turret.weapon || !getTurretChargeSpec(turret.weaponId)) continue;
      const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex);
      if (ts) out.push({ turret, ts });
    }
    return out;
  }

  /**
   * 炮台平台蓄力状态机：
   * - 蓄力弹库与普通弹匣独立：只要平台活着、弹库有弹、冷却结束即可开始；普通武器换弹不会阻止蓄力；
   * - 平台所有武器按各自 chargeTime 一起充能，平台满蓄时长取最长的那门武器；
   * - 松开蓄力键 / 满蓄保持超时 → 平台所有武器同帧释放，消耗 1 发蓄力弹，进入共享冷却；
   * - 冷却结束后必须松开再按（新的按下沿）才会再次启动。
   */
  private stepTankCharge(
    tank: TankRuntime,
    sim: VehicleSimState,
    dt: number,
    wantsCharge: (turret: TurretRuntime, ts: TurretSimState) => boolean,
    cadence: number,
    aimPoint: Point | null,
  ): void {
    const EPS = 1e-9;
    // 0.1 共享冷却推进 / 弹库补弹
    if (tank.chargeCooldown > EPS) {
      tank.chargeCooldown = Math.max(0, tank.chargeCooldown - dt);
      if (tank.chargeCooldown <= EPS) {
        tank.chargeCooldown = 0;
        tank.chargeCooldownDuration = 0;
        tank.chargeAmmo = tank.chargeAmmoMax;
      }
    }

    const chargeTurrets = this.chargeTurretsOf(tank, sim);
    if (!tank.alive || chargeTurrets.length === 0) {
      this.cancelTankCharge(tank);
      tank.chargeHeld = false;
      return;
    }
    const held = chargeTurrets.some(({ turret, ts }) => wantsCharge(turret, ts));
    const canStart = tank.chargeAmmo > 0 && tank.chargeCooldown <= EPS;

    if (tank.chargeActive) {
      if (!held) {
        this.releaseTankCharge(tank, sim, chargeTurrets, cadence, aimPoint);
        tank.chargeHeld = false;
        return;
      }
      const before = tank.charge;
      tank.charge = Math.min(tank.chargeDuration, tank.charge + dt);
      if (before < tank.chargeDuration - EPS && tank.charge >= tank.chargeDuration - EPS) {
        for (const { turret } of chargeTurrets) {
          this.events.push({
            type: 'chargeReady',
            owner: tank.key,
            slotIndex: turret.slotIndex,
            weaponId: turret.weapon!.id,
          });
        }
      }
      if (tank.charge >= tank.chargeDuration - EPS) {
        tank.charge = tank.chargeDuration;
        tank.chargeFullHeld += dt;
        if (tank.chargeFullHeld >= tank.chargeFullHoldLimit - EPS) {
          this.releaseTankCharge(tank, sim, chargeTurrets, cadence, aimPoint);
        }
      }
      tank.chargeHeld = held;
      return;
    }

    // 冷却结束 / 弹库为空时，必须松开再按才能再次启动
    if (!held || !canStart || tank.chargeHeld) {
      tank.chargeHeld = held;
      return;
    }

    let duration = 0;
    let fullHold = 0;
    for (const { turret } of chargeTurrets) {
      const spec = getTurretChargeSpec(turret.weaponId)!;
      duration = Math.max(duration, spec.chargeTime / this.chargeRateScaleOf(turret));
      fullHold = Math.max(fullHold, spec.fullHoldTime);
    }
    if (duration <= 0) return;

    tank.chargeActive = true;
    tank.charge = Math.min(duration, dt);
    tank.chargeDuration = duration;
    tank.chargeFullHoldLimit = Math.max(0.05, fullHold);
    tank.chargeFullHeld = 0;
    tank.chargeHeld = held;
    for (const { turret } of chargeTurrets) {
      const spec = getTurretChargeSpec(turret.weaponId)!;
      this.events.push({
        type: 'chargeStart',
        owner: tank.key,
        slotIndex: turret.slotIndex,
        weaponId: turret.weapon!.id,
        chargeTime: spec.chargeTime / this.chargeRateScaleOf(turret),
      });
    }
  }

  /** 取消平台蓄力（死亡 / 无蓄力武器），不触发冷却、不消耗弹库 */
  private cancelTankCharge(tank: TankRuntime): void {
    tank.charge = 0;
    tank.chargeDuration = 0;
    tank.chargeFullHoldLimit = 0;
    tank.chargeActive = false;
    tank.chargeFullHeld = 0;
    tank.chargeLock = null;
  }

  /**
   * 释放平台蓄力：平台所有武器同帧发射各自弹幕。
   * 只消耗 1 发炮台专属蓄力弹，不消耗普通弹药、不触发普通换弹。
   * 共享冷却取本次参与武器中最长的一条（并计入副武器射速惩罚）。
   */
  private releaseTankCharge(
    tank: TankRuntime,
    sim: VehicleSimState,
    chargeTurrets: Array<{ turret: TurretRuntime; ts: TurretSimState }>,
    cadence: number,
    aimPoint: Point | null,
  ): void {
    const chargeElapsed = tank.charge;
    if (chargeElapsed < TURRET_CHARGE_MIN_HOLD) {
      this.cancelTankCharge(tank);
      return;
    }

    let firedAny = false;
    let sharedCooldown = 0;
    for (const { turret, ts } of chargeTurrets) {
      const w = turret.weapon;
      if (!w) continue;
      const spec = getTurretChargeSpec(turret.weaponId)!;
      const rateScale = this.chargeRateScaleOf(turret);
      const turretDuration = Math.max(1e-9, spec.chargeTime / rateScale);
      const ratio = Math.min(1, Math.max(0, chargeElapsed / turretDuration));
      const shots = Math.max(spec.minShots, chargeShotCountByRatio(spec, ratio));

      const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
      const muzzleLocal = WEAPON_MODELS[w.id].muzzle;
      const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * tank.cellsPerMaster);
      const fireAngle = this.turretFiringAngle(tank, sim, turret, ts, aimPoint);
      const x = pivot.x + Math.cos(fireAngle) * muzzleDist;
      const y = pivot.y + Math.sin(fireAngle) * muzzleDist;
      // 蓄力弹是独立弹种：伤害 / 穿深 / 弹速均按该武器的蓄力参数折算
      const salvoWeapon: WeaponSpec = {
        ...w,
        damage: w.damage * spec.damageScale,
        penetration: w.penetration * spec.penetrationScale,
        muzzleVelocity: w.muzzleVelocity * spec.speedScale,
      };
      const offsets = chargeFanOffsets(shots, spec.spreadDeg, this.deterministic, Math.random, spec.pattern);
      for (const offset of offsets) {
        const angle = fireAngle + offset;
        this.spawnTankShell(tank, turret, salvoWeapon, x, y, angle, spec.visual);
        this.events.push({
          type: 'shot',
          owner: tank.key,
          slotIndex: turret.slotIndex,
          weaponId: w.id,
          x,
          y,
          angle,
        });
      }

      turret.feedback?.onShot();
      if (this.findUnit(tank.key)?.side === 'player') this.stats.shots += shots;
      else this.stats.enemyShots += shots;
      sharedCooldown = Math.max(sharedCooldown, (spec.cooldown * cadence) / rateScale);
      firedAny = true;

      this.events.push({
        type: 'chargeRelease',
        owner: tank.key,
        slotIndex: turret.slotIndex,
        weaponId: w.id,
        x,
        y,
        shots,
        chargeRatio: ratio,
      });
    }

    if (!firedAny) {
      this.cancelTankCharge(tank);
      return;
    }
    tank.chargeAmmo = Math.max(0, tank.chargeAmmo - 1);
    tank.chargeCooldown = Math.max(0.05, sharedCooldown);
    tank.chargeCooldownDuration = tank.chargeCooldown;
    this.cancelTankCharge(tank);
  }

  /** 普通单发（与既有射击流程完全一致，供蓄力短按复用） */
  private fireOrdinaryShot(
    tank: TankRuntime,
    sim: VehicleSimState,
    turret: TurretRuntime,
    ts: TurretSimState,
    aimPoint: Point | null,
    cadence: number,
  ): void {
    const w = turret.weapon;
    if (!w) return;
    const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
    const muzzleLocal = WEAPON_MODELS[w.id].muzzle;
    const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * tank.cellsPerMaster);
    // 主武器按平台角开火；副武器以主武器射击方向为准，微微向主武器瞄准点靠拢
    const fireAngle = this.turretFiringAngle(tank, sim, turret, ts, aimPoint);
    const spreadRad = this.deterministic ? 0 : degToRad((Math.random() * 2 - 1) * w.spreadDeg);
    const shotAngle = fireAngle + spreadRad;
    const x = pivot.x + Math.cos(fireAngle) * muzzleDist;
    const y = pivot.y + Math.sin(fireAngle) * muzzleDist;

    this.spawnTankShell(tank, turret, w, x, y, shotAngle);
    turret.ammo -= 1;
    turret.feedback?.onShot();
    if (this.findUnit(tank.key)?.side === 'player') this.stats.shots += 1;
    else this.stats.enemyShots += 1;
    this.applyTurretShotCost(tank, turret, w, cadence);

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

  /** 发射一发炮弹（不含弹药 / 统计 / 事件，由调用方按单发或齐射统一结算） */
  private spawnTankShell(
    tank: TankRuntime,
    turret: TurretRuntime,
    weapon: WeaponSpec,
    x: number,
    y: number,
    angle: number,
    chargeVisual?: 'pellet' | 'salvo' | 'ap',
  ): void {
    this.shells.push({
      ownerKey: tank.key,
      ownerSide: this.findUnit(tank.key)?.side ?? 'enemy',
      slotIndex: turret.slotIndex,
      weaponId: weapon.id,
      weapon,
      ...(chargeVisual ? { chargeVisual } : {}),
      x,
      y,
      vx: Math.cos(angle) * weapon.muzzleVelocity,
      vy: Math.sin(angle) * weapon.muzzleVelocity,
      traveled: 0,
      maxDistance: maxFlightDistance(weapon),
    });
  }

  /** 射击后的弹药 / 换弹 / 射击间隔结算 */
  private applyTurretShotCost(
    tank: TankRuntime,
    turret: TurretRuntime,
    w: WeaponSpec,
    cadence: number,
  ): void {
    if (turret.ammo <= 0) {
      const reloadTime = Math.max(0, w.reloadTime * cadence);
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
      turret.cooldown = Math.max(0, w.fireInterval * cadence);
    }
  }

  /** 当前炮塔的蓄力节奏倍率（副武器 / 主武器协同惩罚会拉长蓄力时间与冷却） */
  private chargeRateScaleOf(turret: TurretRuntime): number {
    if (!turret.weapon || !turret.weaponId) return 1;
    const base = WEAPON_CATALOG[turret.weaponId];
    return chargeRateScale(base.fireInterval, turret.weapon.fireInterval);
  }

  /** 无 AI 控制器的旧行为：aimPoint 指向最近敌对单位，炮口对准即还击（供既有回归测试） */
  private legacyWantsFire(unit: BattleUnit, input: StepInput, ts: TurretSimState): boolean {
    if (!input.enemyFire || !unit.aimPoint) return false;
    const leadSlot = unit.tank.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(unit.tank, unit.sim, leadSlot);
    const targetAngle = Math.atan2(unit.aimPoint.y - pivot.y, unit.aimPoint.x - pivot.x);
    return Math.abs(angleDifference(targetAngle, ts.angle)) < 0.05;
  }

  /** 无 AI 控制器的旧行为：远距离（≥10 格）使用蓄力齐射 */
  private legacyWantsCharge(unit: BattleUnit, input: StepInput, ts: TurretSimState): boolean {
    if (!input.enemyFire || !unit.aimPoint) return false;
    const distance = Math.hypot(unit.aimPoint.x - unit.sim.x, unit.aimPoint.y - unit.sim.y);
    if (distance < 10) return false;
    if (unit.tank.chargeAmmo <= 0 || unit.tank.chargeCooldown > 0) return false;
    const leadSlot = unit.tank.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(unit.tank, unit.sim, leadSlot);
    const pivotAngle = Math.atan2(unit.aimPoint.y - pivot.y, unit.aimPoint.x - pivot.x);
    return Math.abs(angleDifference(pivotAngle, ts.angle)) < 0.08;
  }

  /**
   * AI 开火判定：目标存在、在有效射程内、炮口与瞄准点夹角在难度容差内。
   * 具体目标 / 射程由 BotController 决策，这里只做「炮口是否对准」的最终校验。
   */
  private botWantsFire(unit: BattleUnit, _turret: TurretRuntime, ts: TurretSimState): boolean {
    const decision = unit.botDecision;
    if (!decision?.wantsFire || !unit.aimPoint) return false;
    const leadSlot = unit.tank.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(unit.tank, unit.sim, leadSlot);
    const targetAngle = Math.atan2(unit.aimPoint.y - pivot.y, unit.aimPoint.x - pivot.x);
    const tolerance = unit.bot?.difficulty.aimToleranceRad ?? 0.09;
    return Math.abs(angleDifference(targetAngle, ts.angle)) <= tolerance;
  }

  /** AI 蓄力判定：战术要求蓄力、目标在射程内、炮口大致对准 */
  private botWantsCharge(unit: BattleUnit, turret: TurretRuntime, ts: TurretSimState): boolean {
    const decision = unit.botDecision;
    if (!decision?.wantsCharge || !unit.aimPoint) return false;
    if (!getTurretChargeSpec(turret.weaponId)) return false;
    const leadSlot = unit.tank.turrets[0]?.slotIndex ?? 0;
    const pivot = turretPivotWorld(unit.tank, unit.sim, leadSlot);
    const targetAngle = Math.atan2(unit.aimPoint.y - pivot.y, unit.aimPoint.x - pivot.x);
    return Math.abs(angleDifference(targetAngle, ts.angle)) < 0.08;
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
      const wallHit = raycastBulletWallHit(this.map, sh.x, sh.y, nx, ny, sh.ownerSide);
      const tWall = wallHit === null ? Number.POSITIVE_INFINITY : wallHit.distance / segLen;
      // 基地炮塔命中判定：只检测开火方的敌方基地存活炮塔（炮塔命中圆先于塔墙）
      const turretHit = this.baseBattle.resolveTurretHit(sh.ownerSide, sh.x, sh.y, nx, ny);
      const tTurret = turretHit === null ? Number.POSITIVE_INFINITY : turretHit.t;
      // 基地核心命中判定：只检测开火方的敌方基地（基地停用 / 已毁时不拦截）
      const baseHit = this.baseBattle.resolveShellHit(sh.ownerSide, sh.x, sh.y, nx, ny);
      const tBase = baseHit === null ? Number.POSITIVE_INFINITY : baseHit.t;

      // 寻找本段弹道上最近的敌对坦克（团队模式可能有多台）
      let targetKey: TankKey | null = null;
      let target: TankRuntime | null = null;
      let targetSim: VehicleSimState | null = null;
      let tHit: number | null = null;
      for (const unit of this.units) {
        if (unit.side === sh.ownerSide || !unit.tank.alive) continue;
        const t = segmentCircleT(sh.x, sh.y, nx, ny, unit.sim.x, unit.sim.y, HIT_RADIUS);
        if (t === null || t > 1) continue;
        if (tHit === null || t < tHit) {
          tHit = t;
          targetKey = unit.key;
          target = unit.tank;
          targetSim = unit.sim;
        }
      }

      // 炮塔架设在塔楼顶：瞄准炮塔时炮弹会先擦到圆形塔墙外环——若弹道到炮塔中心的最近距离
      // 不超过炮塔命中半径，则优先结算塔顶炮塔；只有瞄准塔墙外环（未对准炮塔）才伤害塔墙。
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
          byPlayer: sh.baseTurretIndex === undefined && sh.ownerKey === 'player',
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
          byPlayer: sh.baseTurretIndex === undefined && sh.ownerKey === 'player',
        });
        this.shells.splice(i, 1);
        if (out.destroyedNow) {
          const center = this.baseBattle.placements[baseHit.side].center;
          this.events.push({ type: 'baseDestroyed', side: baseHit.side, x: center.x, y: center.y });
          const winner = out.winner ?? otherBaseSide(baseHit.side);
          this.events.push({ type: 'victory', winner });
          this.settleNeuralEpisode(winner);
          // 对局结束：清空在飞炮弹并停止本帧后续弹道结算
          this.shells = [];
          return;
        }
        continue;
      }

      if (tHit !== null && tHit <= 1) {
        if (!target || !targetSim || !targetKey) continue;
        const hitTargetKey: TankKey = targetKey;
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
              target: hitTargetKey,
              kind: targetDet.kind,
              x: dx,
              y: dy,
              damage: out.damageTaken,
              penetrated: out.hit.penetrated,
              blocked: out.hit.blocked,
              hpAfter: out.hpAfter,
              destroyed: out.destroyed,
              byPlayer: sh.baseTurretIndex === undefined && sh.ownerKey === 'player',
            });
            this.shells.splice(i, 1);
            if (out.destroyedNow) {
              targetDet.frame = null;
              // 被打掉：从转盘脱落，按未装探测器的基准重算整车压重与平台方向机（质量 / 惯量 / 功耗一并卸除）
              target.assembled = assembleUnit({ ...target.blueprint, detector: null });
              this.syncTankDynamics(hitTargetKey);
              this.events.push({ type: 'detectorDestroyed', target: hitTargetKey, kind: targetDet.kind, x: dx, y: dy });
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
          target.chargeActive ? TURRET_CHARGE_HIT_VULNERABILITY : 1,
        );
        // 基地炮塔炮弹不混入玩家 / 敌方坦克的射击统计
        if (sh.baseTurretIndex === undefined) {
          if (sh.ownerSide === 'player') {
            this.stats.hits += 1;
            this.stats.damageDealt += out.damageTaken;
          } else {
            this.stats.enemyHits += 1;
            this.stats.enemyDamage += out.damageTaken;
          }
        }
        this.events.push({
          type: 'hitTank',
          target: hitTargetKey,
          x: hx,
          y: hy,
          damage: out.damageTaken,
          penetrated: out.hit.penetrated,
          blocked: out.hit.blocked,
          hpAfter: out.hpAfter,
          byPlayer: sh.baseTurretIndex === undefined && sh.ownerKey === 'player',
        });
        this.shells.splice(i, 1);
        if (out.coreDestroyedNow) this.explodeTank(hitTargetKey);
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
    const unit = this.findUnit(key);
    if (!unit) return;
    const tank = unit.tank;
    if (!tank.alive) return;
    if (!tank.life.coreDestroyed) applyDamageToHull(tank.life, tank.life.maxHp + 1);
    tank.alive = false;
    tank.respawnAt = this.simTime + RESPAWN_DELAY;
    tank.chargeLock = null;

    const sim = unit.sim;
    const pos = { x: sim.x, y: sim.y };
    sim.hullV = 0;
    sim.hullOmega = 0;
    sim.leftTrackV = 0;
    sim.rightTrackV = 0;
    sim.reverseShift = undefined;
    sim.lastNonZeroDriveDir = undefined;
    sim.driveNeutralTime = 0;
    for (const t of sim.turrets) t.omega = 0;

    // 死亡掉落：该坦克身上的全部星阶一起掉落并立即消失，不可被任何单位拾取。
    const droppedStars = tank.starLevel + tank.pendingOverflowStars;
    tank.overdriveActive = false;
    tank.overdriveUntil = 0;
    tank.pendingOverflowStars = 0;
    tank.pendingOverflowUntil = 0;
    if (tank.starLevel > 0) applyTankStarLevel(tank, 0);
    this.syncTankDynamics(key);
    if (droppedStars > 0) {
      this.events.push({ type: 'starDrop', owner: key, x: pos.x, y: pos.y, stars: droppedStars });
    }

    const surv = computeUnitSurvival(tank.assembled);
    this.events.push({
      type: 'explode',
      owner: key,
      x: pos.x,
      y: pos.y,
      radius: surv.blastRadius,
      coreEnergy: surv.coreEnergy,
    });
    if (unit.isPlayer) this.stats.deaths += 1;
    else if (unit.side === 'enemy') this.stats.kills += 1;

    // 殉爆范围伤害：对全部存活敌方单位结算，墙体完全隔开则不受伤害
    const enemies = this.units.filter((other) => other.side !== unit.side && other.tank.alive);
    if (enemies.length === 0) return;
    const outcomes = resolveCoreExplosion(
      tank.assembled,
      pos,
      enemies.map((other) => ({
        id: other.key,
        x: other.sim.x,
        y: other.sim.y,
        defense: other.tank.assembled.summary.frontDefense,
        hp: other.tank.life.hp,
        occluded:
          raycastBulletWallDistance(this.map, pos.x, pos.y, other.sim.x, other.sim.y, unit.side) !== null,
      })),
    );
    for (let index = 0; index < enemies.length; index += 1) {
      const other = enemies[index]!;
      const result = outcomes.results[index];
      if (!result || result.damage <= 0) continue;
      const applied = applyDamageToHull(other.tank.life, result.damage);
      this.events.push({
        type: 'blastHit',
        target: other.key,
        x: other.sim.x,
        y: other.sim.y,
        damage: applied.damageTaken,
        hpAfter: applied.hpAfter,
      });
      if (applied.coreDestroyedNow) this.explodeTank(other.key);
    }
  }

  private stepRespawns(): void {
    for (const unit of this.units) {
      const tank = unit.tank;
      if (tank.alive || this.simTime < tank.respawnAt) continue;
      // 基地存活且对局未结束才允许重生（基地被毁 = 对局结束，不再重生）
      if (!this.baseBattle.canRespawn(unit.side)) continue;

      // 车库制：玩家阵亡后等待玩家从剩余坦克中选择下一台；6 辆耗尽后不再重生
      if (unit.isPlayer && this.playerGarageLineup.length > 0) {
        const nextIndex = this.playerGarageIndex + 1;
        if (nextIndex >= this.playerGarageLineup.length) continue;
        if (!this.playerGarageChoicePending) {
          this.playerGarageChoicePending = true;
          this.events.push({
            type: 'garageChoiceRequired',
            available: this.playerGarageLineup.slice(nextIndex),
            total: this.playerGarageLineup.length,
          });
        }
        continue;
      }

      // 单台模式 / 非玩家单位：恢复完整组装（含可能已被打掉的转盘探测器）与对应动力学
      tank.assembled = assembleUnit(tank.blueprint);
      resetTankState(tank, unit.sim, unit.spawn, unit.face);
      this.syncTankDynamics(unit.key);
      unit.bot?.reset();
      unit.botDecision = null;
      unit.aimPoint = null;
      this.events.push({ type: 'respawn', owner: unit.key, x: unit.spawn.x, y: unit.spawn.y });
    }
  }
}
