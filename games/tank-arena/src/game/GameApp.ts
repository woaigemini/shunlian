/**
 * 战斗展示主界面
 *
 * 把各模块集成为可直接游玩的完整战斗界面：
 * - 地图：src/maps 七张连续地图 + src/mapRenderer 渲染底图，src/mapModel 连续墙体碰撞 / 弹道遮挡 / 致命地形；
 * - 单位：src/unit 自由组装（底盘 + 炮塔位 + 武器），底盘/武器贴图来自 chassisTexture / weaponFireTexture；
 * - 操控：src/controlDebug 的 WASD 驾驶 + 鼠标瞄准 + 共用转动平台步进（vehicleSim）；
 * - 战斗：src/weapons 真实弹道（弹速、散布、距离衰减、穿深、装填、弹匣）+ 开炮机械反馈 + 飞行弹体贴图；
 * - 生存：src/unit/survival 血条、核心殉爆与范围伤害、重生；
 * - 基地：src/base 基地战斗（耐久 / 一主两副 3 座防御炮塔 / 逐图城墙体瓮城 / 胜负）+
 *   src/baseArt 基地与炮塔贴图 + src/baseAudio 基地防御音效；
 * - 探测器：src/turret/detector 红外（±30° 光速扫掠扇区）/ 雷达（360° 圆波脉冲 + 量化圆点 + IFF）
 *   转盘探测器（独立耐久、可被炮弹打掉）+ src/detectorArt 探测器贴图；
 * - 地图底图：src/mapArt/texturedMap 贴图化地图（可切换回 src/mapRenderer 线框底图）；
 * - 音效 / 音乐：底盘 / 武器 / 炮塔 / 基地防御 / 墙体受击与摧毁 / 坦克受击与核心殉爆六套 Web Audio 实时合成播放器 +
 *   src/maps/mapMusicPlayer 地图环境音乐 + public/assets/maps/battle-redesign 战斗音乐。
 *
 * 本文件只负责渲染、输入、音频与战斗读数，不重复实现任何下层公式。
 */

import '../styles.css';
import './game.css';
import { BASE_SIDES, type BaseSide } from '../base';
import {
  BASE_ART_PX_PER_CELL,
  baseDamageLevel,
  paintBaseDeck,
  paintBaseTurret,
} from '../baseArt';
import {
  BaseFxController,
  paintBaseFxGround,
  paintBaseFxOverlay,
  type BaseAmbientSource,
} from '../baseFxArt';
import { BaseDefenseAudioPlayer, type BaseWallMaterial } from '../baseAudio';
import { OUTCOME_GAME_MIX, OUTCOME_VICTORY_DELAY_SEC, OutcomeAudioPlayer } from '../outcomeAudio';
import { WallAudioPlayer } from '../wallAudio';
import { TankCombatAudioPlayer } from '../tankCombatAudio';
import { BATTLE_VARIANTS } from '../battleMusicLab/meta';
import { paintDetectorOnPlatform } from '../detectorArt';
import {
  EXPLOSION_ART_DURATION,
  explosionArtScaleForRadius,
  paintExplosion,
  paintExplosionScorch,
} from '../explosionArt';
import {
  HIT_ART_DIRECTION,
  HIT_FEEDBACK,
  hitImpactKindFor,
  hitImpactLife,
  hitMarkerKindFor,
  hitMarkerLife,
  hitShakeAmplitude,
  paintDamageVignette,
  paintHitDirection,
  paintHitImpact,
  paintHitMarker,
  paintTankHitFlash,
  type HitArtKind,
  type HitMarkerKind,
} from '../hitArt';
import { renderTexturedMap } from '../mapArt/texturedMap';
import { WallFxController } from '../mapArt/wallFx';
import { paintWallFxGround, paintWallFxOverlay } from '../mapArt/wallFxPaint';
import { MapMusicPlayer } from '../maps/mapMusicPlayer';
import {
  isDetectorOperational,
  type DetectorKind,
} from '../turret/detector';
import { CHASSIS_MODELS, CHASSIS_ORDER } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { ChassisAudioEngine } from '../chassis/chassisAudioPlayer';
import type { ChassisMotionState } from '../chassis/chassisAudio';
import { getChassisSlotCount } from '../chassis/mount';
import {
  createDefaultKeyBindings,
  formatKeyCode,
  resolveChassisIntent,
  type ChassisIntent,
  type KeyBindings,
} from '../controlDebug/bindings';
import { CONTROL_DEBUG_STORAGE_KEY, parseControlSettings } from '../controlDebug/settings';
import { buildMapByBiome, isBiomePresetId, MAP_CATALOG } from '../maps';
import { renderMapBase } from '../mapRenderer';
import type { MapState, MapWall } from '../mapModel';
import { WALL_BRICK, WALL_ICE, WALL_STEEL, type BiomeId } from '../mapTerrain';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  normalizeUnitBlueprint,
  type UnitBlueprint,
} from '../unit';
import { CODE_DEBUG_MEMORY } from '../unit/savedDebugDefaults';
import { TurretAudioPlayer } from '../turret/turretAudioPlayer';
import { DEFAULT_TURRET_AIM_ASSIST } from '../turret/aimAssist';
import { WEAPON_CATALOG, WEAPON_ORDER, weaponAccentColor } from '../weapons/catalog';
import { recommendedFlightScale } from '../weapons/projectileModel';
import { paintProjectileFlight } from '../weapons/projectileTexture';
import type { WeaponKind } from '../weapons/types';
import { WeaponAudioPlayer } from '../weapons/weaponAudioPlayer';
import { paintWeaponFire } from '../weapons/weaponFireTexture';
import {
  FINALE_ART_PALETTE,
  renderVictoryBannerCanvas,
  renderVictoryEmblemCanvas,
  renderVictoryRaysCanvas,
} from '../finaleArt';
import {
  SPAWN_FEEDBACK,
  paintDeploySequenceFrame,
  paintRespawnSequenceFrame,
  paintSpawnRing,
  renderDeployBannerCanvas,
  renderRespawnBannerCanvas,
  respawnRingScaleForRadius,
  spawnArtScaleForRadius,
  spawnRespawnProgress,
  spawnSequenceFrameAt,
  spawnSequenceHoldAlpha,
  type SpawnFlowKind,
} from '../spawnArt';
import {
  GameSim,
  HIT_RADIUS,
  HULL_RADIUS,
  RESPAWN_DELAY,
  turretPivotWorld,
  type SimEvent,
  type TankKey,
  type TankRuntime,
} from './sim';
import { MinimapRadar } from './minimap';
import { OnlineBattle } from '../net/onlineBattle';
import type { OnlineInputSnapshot, OnlineStatus } from '../net/onlineTypes';

/** 渲染尺度：每格像素（CSS px） */
const CELL = 32;

/**
 * 地图视角缩放：
 * - 默认视野 1.0×，最大放大 2.4×（局部跟随）；
 * - 最小倍率固定为 0.41×（可见更大范围战场，不随地图尺寸变化）；
 * - 滚轮每档 1.18×；坦克静止、停火且无操作 2.8 秒后，放大状态自动回到 1.0× 默认视野
 *   （主动缩小到 1.0× 以下看更远视野时不会被自动拉回）。
 */
const CAMERA_MIN_ZOOM = 0.41;
const CAMERA_DEFAULT_ZOOM = 1;
const CAMERA_MAX_ZOOM = 2.4;
const CAMERA_WHEEL_STEP = 1.18;
const CAMERA_WHEEL_THRESHOLD = 100;
const CAMERA_AUTO_RETURN_DELAY = 2.8;
const CAMERA_WHEEL_HOLD = 1.2;

/**
 * 阵亡「直升机视角」运镜（镜头焦点从阵亡位置飞回己方基地停机坪）：
 * 原地升空拉远 → 保持航拍高度巡航 → 在基地上空降落回默认视野，随后开始基地读秒。
 */
const RESPAWN_CAM_RISE_TIME = 0.4;
const RESPAWN_CAM_FLY_TIME = 0.7;
const RESPAWN_CAM_LAND_TIME = 0.46;
/** 直升机航拍视野倍率（< 1 = 拉远俯瞰；玩家当前视野更广时保持原倍率） */
const RESPAWN_CAM_ZOOM = 0.55;
/** 巡航航线的侧向弧线幅度（格），让「飞过去」的轨迹不是死板直线 */
const RESPAWN_CAM_BEND_CELLS = 1.4;

/** 基地城墙（id 形如 base-wall-<side>-<n>）的墙体数值 ID → 基地城墙音效材质（砖 / 冰 / 钢）；非基地城墙或未知材质返回 null */
function baseWallMaterialOf(wallId: number): BaseWallMaterial | null {
  if (wallId === WALL_BRICK) return 'brick';
  if (wallId === WALL_ICE) return 'ice';
  if (wallId === WALL_STEEL) return 'steel';
  return null;
}

/** 基地城墙受击播放增益：按武器口径递进（与烘焙满强度素材对齐，轻武器不喧宾夺主） */
function baseWallHitGain(weaponId: WeaponKind): number {
  if (weaponId === 'heavy-cannon') return 0.94;
  if (weaponId === 'standard-cannon') return 0.8;
  if (weaponId === 'light-cannon') return 0.64;
  return 0.46;
}

function baseWallHitClipKind(
  material: BaseWallMaterial,
): 'wall-hit-brick' | 'wall-hit-ice' | 'wall-hit-steel' {
  if (material === 'brick') return 'wall-hit-brick';
  if (material === 'ice') return 'wall-hit-ice';
  return 'wall-hit-steel';
}

function baseWallExplodeClipKind(
  material: BaseWallMaterial,
): 'wall-explode-brick' | 'wall-explode-ice' | 'wall-explode-steel' {
  if (material === 'brick') return 'wall-explode-brick';
  if (material === 'ice') return 'wall-explode-ice';
  return 'wall-explode-steel';
}
/**
 * 离屏底图单边像素上限：地图放大到 300+ 格后，若仍按 32 px/格 生成底图，
 * 单张画布会达到 10000×7500（约 300MB）并超出部分设备的画布面积上限。
 * 这里按最长边封顶自动降低底图像素密度（与原 132×90 地图约 4200×2900 的内存同量级），
 * 每帧再裁剪缩放绘制到屏幕，画质与底图内存占用保持平衡。
 */
const MAP_BASE_MAX_PX = 4096;

interface Spark {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  size: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
  big: boolean;
}

/** 坦克核心殉爆序列帧特效（美术：src/explosionArt · 8 帧 / 0.95 s） */
interface TankExplosionFx {
  x: number;
  y: number;
  /** 爆炸半径（格），与 coreExplosion 的 blastRadius 同口径 */
  radius: number;
  age: number;
  life: number;
  side: TankKey;
}

/** 爆炸后留在地面的焦痕贴花（淡出后移除） */
interface ScorchDecalFx {
  x: number;
  y: number;
  radius: number;
  age: number;
  life: number;
}

/** 受击爆点（美术：src/hitArt · 击穿暖色 / 未击穿冷色 / 墙体中性灰） */
interface HitImpactFx {
  kind: HitArtKind;
  x: number;
  y: number;
  /** 炮弹入射方向（未击穿火花束朝 -X 反向弹开） */
  rotation: number;
  age: number;
  life: number;
}

/** 准星命中标记（玩家炮弹命中敌方目标时在准星处弹出） */
interface HitMarkerFx {
  kind: HitMarkerKind;
  x: number;
  y: number;
  age: number;
  life: number;
}

/** 玩家受击方向指示（指向攻击来源） */
interface DamageDirectionFx {
  angle: number;
  age: number;
  life: number;
  strong: boolean;
}

/** 微自动吸附“进入 / 离开吸附区”瞬间在准星处扩散的涟漪（世界格坐标） */
interface AssistRipple {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  /** true = 进入吸附区（亮金扩散），false = 脱离吸附区（淡灰收缩） */
  strong: boolean;
}

/** 副炮向主炮靠拢的开火瞬间动画：炮管在已靠拢角基础上再快速一摆并回弹收回（无文字、无辅助线） */
interface ConvergeFx {
  key: TankKey;
  slotIndex: number;
  /** 靠拢修正角（rad，带符号：正为顺时针） */
  correction: number;
  age: number;
  life: number;
}

/** 加入战斗（部署入场）/ 复活 序列帧特效（美术：src/spawnArt · 8 帧翻转书 + 末帧淡出） */
interface SpawnSequenceFx {
  kind: SpawnFlowKind;
  side: TankKey;
  x: number;
  y: number;
  age: number;
  life: number;
}

/** 屏幕顶部横幅：加入战斗（ENGAGE）/ 复活（REDEPLOY） */
interface SpawnBannerFx {
  kind: SpawnFlowKind;
  age: number;
  life: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 胜利终局美术贴图（懒渲染缓存：光辉 1024² / 徽记 512² / 绶带 1024×320） */
let victoryArtCache: { rays: HTMLCanvasElement; emblem: HTMLCanvasElement; banner: HTMLCanvasElement } | null = null;

function getVictoryArt(): { rays: HTMLCanvasElement; emblem: HTMLCanvasElement; banner: HTMLCanvasElement } {
  if (!victoryArtCache) {
    victoryArtCache = {
      rays: renderVictoryRaysCanvas(),
      emblem: renderVictoryEmblemCanvas(),
      banner: renderVictoryBannerCanvas(),
    };
  }
  return victoryArtCache;
}

/** 入场 / 复活横幅贴图（懒渲染缓存：ENGAGE / REDEPLOY 各 1024×320） */
let spawnBannerCache: { deploy: HTMLCanvasElement; respawn: HTMLCanvasElement } | null = null;

function getSpawnBannerArt(): { deploy: HTMLCanvasElement; respawn: HTMLCanvasElement } {
  if (!spawnBannerCache) {
    spawnBannerCache = {
      deploy: renderDeployBannerCanvas(),
      respawn: renderRespawnBannerCanvas(),
    };
  }
  return spawnBannerCache;
}

function smooth01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function easeOutCubic01(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - (1 - x) ** 3;
}

function easeInOutCubic01(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

function easeOutBack01(t: number): number {
  const x = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target.isContentEditable;
}

/** 读取操控展示台保存的改键（含探测器键 F）：同一浏览器下展示台改键后，整合版直接沿用；无存档时回退默认键位 */
function loadGameKeyBindings(): KeyBindings {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(CONTROL_DEBUG_STORAGE_KEY);
      if (raw) return parseControlSettings(raw).bindings;
    }
  } catch {
    // 本地存储不可用（隐私模式 / 测试环境）时回退默认键位
  }
  return createDefaultKeyBindings();
}

/**
 * 初始玩家蓝图：沿用代码级调试默认配置；若主炮位空置则补装标准炮，保证一进页面即可开火演示。
 * 对战入口只接受合规蓝图：调试默认配置若带有沙盒自由滑条改动 / 违规挂载，回退为同底盘默认配装并提示原因。
 */
function createInitialBlueprint(): { blueprint: UnitBlueprint; notice: string } {
  const saved = CODE_DEBUG_MEMORY?.playground.blueprint;
  const base = saved
    ? normalizeUnitBlueprint(JSON.parse(JSON.stringify(saved)) as UnitBlueprint)
    : createDefaultUnitBlueprint('medium-tank');
  if (base.slots[0] && base.slots[0].weaponId === null) {
    base.slots[0] = createSlotAssembly('standard-cannon');
  }
  const assembled = assembleUnit(base);
  if (assembled.compatible) return { blueprint: base, notice: '' };
  const firstError = assembled.issues.find((issue) => issue.level === 'error');
  return {
    blueprint: createDefaultUnitBlueprint(base.profile),
    notice: `默认配装不合规（${firstError?.message ?? '存在违规项'}），已回退为默认配装进入战斗。`,
  };
}

/** 联机战斗启动参数（来自瞬连游戏库 / 房间码） */
export interface GameAppOnlineOptions {
  code: string;
  role: 'host' | 'guest';
  map?: BiomeId;
  onStatus?: (status: OnlineStatus, detail?: string) => void;
}

export interface GameAppOptions {
  online?: GameAppOnlineOptions;
  /** 联机模式使用标准化配装，确保双方模拟一致 */
  blueprint?: UnitBlueprint;
  enemyBlueprint?: UnitBlueprint;
  map?: BiomeId;
}

export class GameApp {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  /** 左上角战术小地图（网格 + 雷达扫描） */
  private minimap: MinimapRadar;
  private mapSelect: HTMLSelectElement;
  private profileSelect: HTMLSelectElement;
  private weaponsEl: HTMLElement;
  private detectorSelect: HTMLSelectElement;
  private resetBtn: HTMLButtonElement;
  private pauseBtn: HTMLButtonElement;
  private soundCheck: HTMLInputElement;
  private enemyFireCheck: HTMLInputElement;
  private debugCheck: HTMLInputElement;
  private texMapCheck: HTMLInputElement;
  private battleMusicSelect: HTMLSelectElement;
  private readoutEl: HTMLElement;
  /** 配装提示条（违规选择被拦截 / 初始蓝图回退说明） */
  private buildNoticeEl: HTMLElement | null;

  private blueprint: UnitBlueprint;
  private enemyBlueprint: UnitBlueprint;
  private biome: BiomeId = 'desert';
  private map!: MapState;
  private mapBase!: HTMLCanvasElement;
  /** 离屏底图每格像素数（大地图自动降密，≤ CELL） */
  private mapBasePxPerCell = CELL;
  /** 是否使用贴图化地图底图（src/mapArt/texturedMap）；关闭则回退到线框底图 renderMapBase */
  private texturedMapEnabled = true;
  private sim!: GameSim;

  private readonly bindings: KeyBindings = loadGameKeyBindings();
  private readonly pressed = new Set<string>();
  private mouseDown = false;
  private pointerInside = false;
  private mouseCss = { x: 0, y: 0 };
  private mouseWorld = { x: 0, y: 0 };
  private lastIntent: ChassisIntent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

  private cam = { x: 0, y: 0 };
  private viewW = 960;
  private viewH = 600;
  private dpr = 1;
  private paused = false;
  private debug = true;
  /** 所在模式是否处于激活状态（战斗模式切换时停用后台模式的模拟、输入与音频） */
  private active = true;
  /** 地图视角缩放状态（0.41× 最小视野 ～ 1.0× 默认视野 ～ 2.4× 局部跟随） */
  private zoom = 1;
  private targetZoom = 1;
  private zoomIdle = 0;
  private zoomHold = 0;
  private zoomAutoReturn = false;
  private wheelAccum = 0;
  /** 上一帧玩家是否存活（用于检测阵亡瞬间：启动直升机视角运镜回基地） */
  private playerWasAlive = true;
  /** 阵亡「直升机视角」运镜状态：null = 未进行；期间相机完全由轨迹驱动（升高 → 巡航 → 降落） */
  private respawnCam: {
    /** 已进行时间（秒） */
    age: number;
    /** 起点焦点（阵亡瞬间的镜头中心，世界格） */
    fromX: number;
    fromY: number;
    /** 阵亡瞬间的视野倍率 */
    fromZoom: number;
    /** 终点焦点（己方基地停机坪，世界格） */
    toX: number;
    toY: number;
    /** 本次航拍的巡航倍率（取玩家当前倍率与默认航拍倍率的较小值） */
    heliZoom: number;
  } | null = null;
  /** 终局结算：是否已进入结算计时 / 结算起始时间戳（performance.now） */
  private finaleShown = false;
  private finaleAt = 0;

  private sparks: Spark[] = [];
  private floats: FloatText[] = [];
  /** 坦克核心殉爆序列帧（美术：src/explosionArt） */
  private explosions: TankExplosionFx[] = [];
  /** 爆炸后残留的地面焦痕贴花 */
  private scorches: ScorchDecalFx[] = [];
  /** 受击爆点（击穿 / 未击穿 / 墙体） */
  private hitImpacts: HitImpactFx[] = [];
  /** 准星命中标记（击穿 / 未击穿 / 击毁） */
  private hitMarkers: HitMarkerFx[] = [];
  /** 玩家受击方向指示 */
  private damageDirections: DamageDirectionFx[] = [];
  /** 坦克受击闪白计时（剩余秒数） */
  private tankHitFlash: Record<TankKey, number> = { player: 0, enemy: 0 };
  /** 屏幕受击红晕计时（剩余秒数） */
  private damageVignette = 0;
  /** 镜头震动（已进行时间 / 总时长 / 幅度 px） */
  private camShake = { age: 0, life: 0, amp: 0 };
  /** 墙体受击 / 摧毁美术控制器（材质专属碎屑、弹痕、残骸贴花） */
  private readonly wallFx = new WallFxController();
  /** 基地受击 / 阶段跃迁 / 摧毁爆炸美术控制器（基地专属爆点、护盾涟漪、环境战损、8 帧殉爆与永久焦痕） */
  private readonly baseFx = new BaseFxController();
  /** 逐墙受损档位（wall.id → 0 完好 / 1 受损 / 2 濒毁）：掉血跨阈值时切换受损贴图并重绘底图 */
  private readonly wallDamageLevels = new Map<string, 0 | 1 | 2>();
  /** 有效地图静态墙体几何快照（含之后被毁的墙段）：破口残骸贴花取墙体走向用 */
  private wallGeometries = new Map<string, MapWall>();
  /** 本次被直接打毁的墙段 → 击毁武器（wallDestroyed 事件据此选择摧毁威力档） */
  private readonly pendingWallDestroyWeapons = new Map<string, WeaponKind>();
  /** 微自动吸附进入/离开吸附区的涟漪动画 */
  private assistRipples: AssistRipple[] = [];
  /** 副炮向主炮靠拢的开火瞬间动画（炮管快速一摆再回弹收回） */
  private convergeFx: ConvergeFx[] = [];
  /** 副炮炮管当前平滑靠拢偏角（rad，按 `${key}:${slotIndex}` 索引）：副炮台缓缓转向主炮瞄准方向 */
  private secondaryAimOffset = new Map<string, number>();
  /** 上一帧是否处于微自动吸附状态（用于检测进入/离开吸附区瞬间） */
  private snapWasActive = false;
  private lastSnapPoint = { x: 0, y: 0 };
  /** 基地各座防御炮塔的开火后坐量（0–1，按 side → turretIndex 索引，随时间衰减） */
  private baseTurretRecoil: Record<BaseSide, number[]> = { player: [0, 0, 0], enemy: [0, 0, 0] };
  /** 加入战斗（部署入场）/ 复活 序列帧特效记录（美术：src/spawnArt · 8 帧翻转书 + 末帧淡出） */
  private spawnSequences: SpawnSequenceFx[] = [];
  /** 屏幕顶部横幅（加入战斗 ENGAGE / 复活 REDEPLOY，滑入 → 停留 → 淡出） */
  private spawnBanner: SpawnBannerFx | null = null;

  private audio: {
    chassis: ChassisAudioEngine;
    weapon: WeaponAudioPlayer;
    turret: TurretAudioPlayer;
    base: BaseDefenseAudioPlayer;
    outcome: OutcomeAudioPlayer;
    wall: WallAudioPlayer;
    tankCombat: TankCombatAudioPlayer;
    mapMusic: MapMusicPlayer;
  } | null = null;
  private audioUnlocked = false;
  private soundEnabled = true;
  /** 战斗音乐（battle-redesign 烘焙 WAV，按曲目 id 切换循环播放） */
  private battleMusic: HTMLAudioElement | null = null;
  private battleTrackId = '';

  private rafId = 0;
  private lastTime = 0;
  private fps = 60;
  private uiAccum = 0;
  /** P2P 联机锁步控制器（单机模式为 null） */
  private online: OnlineBattle | null = null;
  /** 是否为联机模式：GameSim 以此开启确定性零散布 */
  private onlineMode = false;

  constructor(options: GameAppOptions = {}) {
    this.onlineMode = Boolean(options.online);
    const need = <T extends HTMLElement>(id: string): T => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`缺少整合版页面元素 #${id}`);
      return el as T;
    };
    this.canvas = need<HTMLCanvasElement>('game-canvas');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
    this.ctx = ctx;
    this.minimap = new MinimapRadar(need<HTMLCanvasElement>('game-minimap-canvas'));
    this.mapSelect = need<HTMLSelectElement>('g-map');
    this.profileSelect = need<HTMLSelectElement>('g-profile');
    this.weaponsEl = need<HTMLElement>('g-weapons');
    this.detectorSelect = need<HTMLSelectElement>('g-detector');
    this.resetBtn = need<HTMLButtonElement>('g-reset');
    this.pauseBtn = need<HTMLButtonElement>('g-pause');
    this.soundCheck = need<HTMLInputElement>('g-sound');
    this.enemyFireCheck = need<HTMLInputElement>('g-enemy-fire');
    this.debugCheck = need<HTMLInputElement>('g-debug');
    this.texMapCheck = need<HTMLInputElement>('g-texmap');
    this.battleMusicSelect = need<HTMLSelectElement>('g-battle-music');
    this.readoutEl = need<HTMLElement>('g-readout');
    this.buildNoticeEl = document.getElementById('g-build-notice');
    // 操作提示里的探测器键跟随操控方案（默认 F，改键后同步显示）
    const hintEl = document.querySelector<HTMLElement>('.game-hint');
    if (hintEl) {
      const detLabel = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '—';
      hintEl.textContent = `WASD 驾驶 · 鼠标瞄准 · 左键 / 空格 开火 · 按住 ${detLabel} 探测 · R 重置 · P 暂停`;
    }
    this.debug = this.debugCheck.checked;
    this.texturedMapEnabled = this.texMapCheck.checked;

    const initialBuild = options.blueprint
      ? { blueprint: options.blueprint, notice: '' }
      : createInitialBlueprint();
    this.blueprint = initialBuild.blueprint;
    this.enemyBlueprint =
      options.enemyBlueprint ?? createDefaultUnitBlueprint('light-tank', '敌方轻坦（轻炮）');
    if (options.map && isBiomePresetId(options.map)) this.biome = options.map;

    this.populateSelects();
    this.populateBattleMusicSelect();
    this.resizeCanvas();
    this.loadMap(this.biome);
    this.bindEvents();
    this.showBuildNotice(initialBuild.notice);

    if (options.online) {
      // 联机模式：等待连接期间暂停；地图与配装双方固定，禁止改动
      this.paused = true;
      this.mapSelect.disabled = true;
      this.profileSelect.disabled = true;
      this.enemyFireCheck.disabled = true;
      this.resetBtn.style.display = 'none';
      this.pauseBtn.style.display = 'none';
      if (hintEl) {
        const detLabel = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '—';
        hintEl.textContent = `WASD 驾驶 · 鼠标瞄准 · 左键 / 空格 开火 · 按住 ${detLabel} 探测 · P2P 联机对战`;
      }
      this.online = new OnlineBattle({
        code: options.online.code,
        role: options.online.role,
        game: this,
        onStatus: options.online.onStatus,
      });
      void this.online.start();
    }

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    (window as unknown as { __gameApp?: GameApp }).__gameApp = this;
  }

  /* ───────────────────────── P2P 联机接口 ───────────────────────── */

  /** OnlineBattle 每个锁步帧调用：本地输入 → 己方，远程输入 → 敌方 */
  advanceOnlineStep(local: OnlineInputSnapshot, remote: OnlineInputSnapshot): void {
    this.sim.step({
      dt: 1 / 60,
      chassisIntent: local.intent,
      mouseAim: local.mouseAim,
      fireHeld: local.fireHeld,
      detectorHeld: local.detectorHeld,
      enemyControlled: true,
      enemyChassisIntent: remote.intent,
      enemyMouseAim: remote.mouseAim,
      enemyFireHeld: remote.fireHeld,
      enemyDetectorHeld: remote.detectorHeld,
    });
    this.handleEvents(this.sim.drainEvents());
    this.stepEffects(1 / 60);
  }

  getOnlineMapWidth(): number {
    return this.sim.map.width;
  }

  setOnlinePaused(paused: boolean): void {
    this.paused = paused;
  }

  destroy(): void {
    this.active = false;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointerdown', this.onWindowPointerDown, true);
    this.audio?.chassis.dispose();
    this.audio?.weapon.dispose();
    this.audio?.turret.dispose();
    this.audio?.base.stopAll();
    this.audio?.outcome.dispose();
    this.audio?.wall.dispose();
    this.audio?.tankCombat.dispose();
    this.audio?.mapMusic.dispose();
    void this.online?.destroy();
    this.online = null;
    if (this.battleMusic) {
      this.battleMusic.pause();
      this.battleMusic.removeAttribute('src');
      this.battleMusic = null;
    }
  }

  /** 切换激活状态：后台模式停止模拟循环、键盘输入与音频；回到前台时恢复 */
  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.pressed.clear();
    this.mouseDown = false;
    if (active) {
      this.lastTime = performance.now();
      // 切换回前台时按当前存活状态复位运镜（阵亡则直接停在基地读秒构图，不补播直升机运镜）
      this.respawnCam = null;
      this.playerWasAlive = this.sim.player.alive;
      this.resizeCanvas();
      this.snapCamera();
      this.rafId = requestAnimationFrame(this.tick);
      if (this.audio && this.audioUnlocked && this.soundEnabled) {
        this.applyMasterVolumes();
        this.setupTurretVoices();
        this.syncMapMusic();
        this.syncBattleMusic();
      }
    } else {
      cancelAnimationFrame(this.rafId);
      if (this.audio) {
        this.audio.chassis.stopAll(true);
        this.audio.weapon.stopAll(true);
        this.audio.turret.stopAll(true);
        this.audio.base.stopAll();
        this.audio.outcome.stopAll();
        this.audio.wall.stopAll();
        this.audio.tankCombat.stopAll();
        this.audio.mapMusic.stop();
      }
      this.battleMusic?.pause();
    }
  }

  /** 当前地图视角倍率（0.41× 最小视野 ～ 1.0× 默认视野 ～ 2.4× 局部跟随） */
  getZoom(): number {
    return this.zoom;
  }

  /** 当前地图可缩到的最小倍率（固定 0.41×） */
  getMinZoom(): number {
    return CAMERA_MIN_ZOOM;
  }

  /** 调整目标视角倍率（按钮 / 滚轮）：steps > 0 放大、< 0 缩小，每步 1.18 倍；返回目标倍率 */
  adjustZoom(steps: number): number {
    if (!Number.isFinite(steps) || steps === 0) return this.targetZoom;
    if (this.zoomAutoReturn) {
      this.zoomAutoReturn = false;
      this.targetZoom = this.zoom;
    }
    this.targetZoom = clamp(
      this.targetZoom * CAMERA_WHEEL_STEP ** clamp(steps, -6, 6),
      CAMERA_MIN_ZOOM,
      CAMERA_MAX_ZOOM,
    );
    this.zoomHold = CAMERA_WHEEL_HOLD;
    this.zoomIdle = 0;
    return this.targetZoom;
  }

  /** 平滑回到默认视野（1.0×） */
  resetZoom(): void {
    this.targetZoom = CAMERA_DEFAULT_ZOOM;
    this.zoomIdle = 0;
    this.zoomHold = 0;
    this.zoomAutoReturn = false;
    this.wheelAccum = 0;
  }

  /** 缩小到最小视野（0.41×） */
  fitZoom(): void {
    this.targetZoom = CAMERA_MIN_ZOOM;
    this.zoomIdle = 0;
    this.zoomHold = 0;
    this.zoomAutoReturn = false;
    this.wheelAccum = 0;
  }

  /* ───────────────────────── 初始化与面板 ───────────────────────── */

  private populateSelects(): void {
    this.mapSelect.innerHTML = '';
    for (const meta of MAP_CATALOG) {
      const opt = document.createElement('option');
      opt.value = meta.biome;
      opt.textContent = `${meta.name} · ${meta.subtitle}`;
      if (meta.biome === this.biome) opt.selected = true;
      this.mapSelect.append(opt);
    }

    this.profileSelect.innerHTML = '';
    for (const id of CHASSIS_ORDER) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = CHASSIS_MODELS[id].name;
      if (id === this.blueprint.profile) opt.selected = true;
      this.profileSelect.append(opt);
    }
  }

  /** 战斗音乐下拉：关 + 六首已烘焙曲目（public/assets/maps/battle-redesign/<id>.wav） */
  private populateBattleMusicSelect(): void {
    this.battleMusicSelect.innerHTML = '';
    const off = document.createElement('option');
    off.value = '';
    off.textContent = '关（仅地图环境音乐）';
    this.battleMusicSelect.append(off);
    for (const meta of BATTLE_VARIANTS) {
      const opt = document.createElement('option');
      opt.value = meta.id;
      opt.textContent = `${meta.code} ${meta.name}`;
      this.battleMusicSelect.append(opt);
    }
    this.battleMusicSelect.value = '';
  }

  private rebuildWeaponSelects(): void {
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const slotCount = Math.max(nativeCount, this.blueprint.slots.length);
    this.weaponsEl.innerHTML = '';
    for (let i = 0; i < slotCount; i += 1) {
      const row = document.createElement('label');
      row.className = 'gp-weapon-row';
      const label = document.createElement('span');
      label.textContent = i === 0 ? '主炮位' : i === 1 ? '副炮位' : `扩展位 ${i + 1}`;
      const select = document.createElement('select');
      const current = this.blueprint.slots[i]?.weaponId ?? null;
      const options: Array<{ value: string; text: string }> = [
        { value: '', text: '空炮塔座' },
        ...WEAPON_ORDER.map((id) => ({ value: id as string, text: WEAPON_CATALOG[id].name })),
      ];
      for (const o of options) {
        const opt = document.createElement('option');
        opt.value = o.value;
        opt.textContent = o.text;
        if ((current ?? '') === o.value) opt.selected = true;
        select.append(opt);
      }
      select.addEventListener('change', () => {
        const value = select.value === '' ? null : (select.value as WeaponKind);
        this.setSlotWeapon(i, value);
        this.blurActiveControl();
      });
      row.append(label, select);
      this.weaponsEl.append(row);
    }
  }

  /** 显示 / 清除配装提示条（空字符串 = 隐藏） */
  private showBuildNotice(text: string): void {
    if (!this.buildNoticeEl) return;
    this.buildNoticeEl.textContent = text;
    this.buildNoticeEl.hidden = text === '';
  }

  /** 对战入口只接受合规蓝图：不合规时返回首条错误原因，否则返回空字符串 */
  private incompatibilityReason(candidate: UnitBlueprint): string {
    const assembled = assembleUnit(candidate);
    if (assembled.compatible) return '';
    return assembled.issues.find((issue) => issue.level === 'error')?.message ?? '该配装不合规';
  }

  private setSlotWeapon(index: number, weaponId: WeaponKind | null): void {
    const candidate = normalizeUnitBlueprint({
      ...this.blueprint,
      slots: this.blueprint.slots.map((slot, i) => (i === index ? createSlotAssembly(weaponId) : slot)),
    });
    const reason = this.incompatibilityReason(candidate);
    if (reason) {
      // 违规配装不能带入对战：保持原配装并回滚下拉框显示
      this.rebuildWeaponSelects();
      this.showBuildNotice(`无法选择：${reason}`);
      return;
    }
    this.blueprint = candidate;
    this.sim.setPlayerBlueprint(this.blueprint);
    this.showBuildNotice('');
    this.afterUnitRebuilt();
  }

  private setProfile(profile: UnitBlueprint['profile']): void {
    const candidate = createDefaultUnitBlueprint(profile);
    const reason = this.incompatibilityReason(candidate);
    if (reason) {
      this.profileSelect.value = this.blueprint.profile;
      this.showBuildNotice(`无法切换：${reason}`);
      return;
    }
    this.blueprint = candidate;
    this.sim.setPlayerBlueprint(this.blueprint);
    this.rebuildWeaponSelects();
    this.showBuildNotice('');
    this.afterUnitRebuilt();
  }

  /** 炮台转盘探测器（红外 / 雷达二选一；null = 不安装）：经 normalizeUnitBlueprint 补齐默认规格后重新组装 */
  private setDetector(kind: DetectorKind | null): void {
    const candidate = normalizeUnitBlueprint({
      ...this.blueprint,
      detector: kind ? { id: kind === 'infrared' ? 'infrared-detector' : 'radar-detector', kind } : null,
    });
    const reason = this.incompatibilityReason(candidate);
    if (reason) {
      this.detectorSelect.value = this.blueprint.detector?.kind ?? '';
      this.showBuildNotice(`无法选择：${reason}`);
      return;
    }
    this.blueprint = candidate;
    this.sim.setPlayerBlueprint(this.blueprint);
    this.showBuildNotice('');
    this.afterUnitRebuilt();
  }

  private loadMap(biome: BiomeId): void {
    this.biome = biome;
    const rawMap = buildMapByBiome(biome);
    this.sim = new GameSim({
      map: rawMap,
      playerBlueprint: this.blueprint,
      enemyBlueprint: this.enemyBlueprint,
      deterministic: this.onlineMode,
    });
    // 有效地图 = 原地图 + 双方基地城墙体（底图渲染 / 碰撞 / 弹道统一口径）
    this.map = this.sim.map;
    this.wallFx.reset();
    this.wallDamageLevels.clear();
    this.pendingWallDestroyWeapons.clear();
    this.wallGeometries = new Map(this.map.walls.map((w) => [w.id, w]));
    this.mapBase = this.renderMapBaseCanvas();
    this.minimap.setMap(this.map);
    this.rebuildWeaponSelects();
    this.profileSelect.value = this.blueprint.profile;
    this.afterUnitRebuilt();
    // 进入战场：双方停机坪播放「加入战斗」部署序列 + 顶部 ENGAGE 横幅
    this.triggerDeployFx();
    this.syncMapMusic();
  }

  private renderMapBaseCanvas(): HTMLCanvasElement {
    const pxPerCell = Math.min(CELL, MAP_BASE_MAX_PX / Math.max(this.map.width, this.map.height));
    this.mapBasePxPerCell = pxPerCell;
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(this.map.width * pxPerCell));
    off.height = Math.max(1, Math.round(this.map.height * pxPerCell));
    const ctx = off.getContext('2d');
    if (!ctx) throw new Error('无法创建地图离屏画布');
    if (this.texturedMapEnabled) {
      // 贴图化底图：地面 / 地形 / 墙体全部用 src/mapArt 的程序化贴图铺贴；
      // 已受损墙体按逐墙档位切换到「受损 / 濒毁」贴图（裂缝、破口随掉血逐步出现）
      renderTexturedMap(ctx, this.map, {
        view: { x0: 0, y0: 0, w: this.map.width, h: this.map.height },
        ...(this.wallDamageLevels.size > 0 ? { wallDamage: this.wallDamageLevels } : {}),
      });
    } else {
      renderMapBase(ctx, this.map, false, CELL);
    }
    return off;
  }

  /** 单位重建 / 切图 / 重置后：清空特效、镜头回位、音频声部重新绑定 */
  private afterUnitRebuilt(): void {
    this.finaleShown = false;
    this.finaleAt = 0;
    // 切图 / 重置 / 换装后视角回到默认 1.0×
    this.zoom = 1;
    this.targetZoom = 1;
    this.zoomIdle = 0;
    this.zoomHold = 0;
    this.zoomAutoReturn = false;
    this.wheelAccum = 0;
    this.playerWasAlive = true;
    this.respawnCam = null;
    this.sparks = [];
    this.floats = [];
    this.spawnSequences = [];
    this.spawnBanner = null;
    this.baseFx.reset();
    this.explosions = [];
    this.scorches = [];
    this.hitImpacts = [];
    this.hitMarkers = [];
    this.damageDirections = [];
    this.tankHitFlash = { player: 0, enemy: 0 };
    this.damageVignette = 0;
    this.camShake = { age: 0, life: 0, amp: 0 };
    this.assistRipples = [];
    this.convergeFx = [];
    this.secondaryAimOffset.clear();
    this.snapWasActive = false;
    this.baseTurretRecoil = {
      player: this.sim.baseBattle.bases.player.turrets.map(() => 0),
      enemy: this.sim.baseBattle.bases.enemy.turrets.map(() => 0),
    };
    this.detectorSelect.value = this.blueprint.detector?.kind ?? '';
    this.snapCamera();
    if (this.audio) {
      this.audio.chassis.stopAll(true);
      for (const id of WEAPON_ORDER) this.audio.weapon.resetWeapon(id);
      this.audio.turret.stopAll(true);
      this.audio.base.stopAll();
      this.audio.outcome.stopAll();
      this.audio.wall.stopAll();
      this.audio.tankCombat.stopAll();
      if (this.audioUnlocked) this.setupTurretVoices();
    }
  }

  /* ───────────────────────── 事件绑定 ───────────────────────── */

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointerdown', this.onWindowPointerDown, true);

    this.canvas.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseCss.x = ev.clientX - rect.left;
      this.mouseCss.y = ev.clientY - rect.top;
      this.pointerInside = true;
    });
    this.canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      this.blurActiveControl();
      this.mouseDown = true;
      this.pointerInside = true;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseCss.x = ev.clientX - rect.left;
      this.mouseCss.y = ev.clientY - rect.top;
      this.ensureAudio();
      ev.preventDefault();
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.pointerInside = false;
    });
    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    // 鼠标滚轮缩放地图视角（1.0× ～ 2.4×，每档 1.18 倍）：只响应指针在战场内滚动
    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        if (!this.active) return;
        const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
        if (!Number.isFinite(dy) || dy === 0) return;
        if (this.wheelAccum !== 0 && Math.sign(dy) !== Math.sign(this.wheelAccum)) this.wheelAccum = 0;
        this.wheelAccum = clamp(this.wheelAccum + dy, -CAMERA_WHEEL_THRESHOLD * 4, CAMERA_WHEEL_THRESHOLD * 4);
        let steps = 0;
        let dir = 0;
        while (Math.abs(this.wheelAccum) >= CAMERA_WHEEL_THRESHOLD && steps < 4) {
          dir = this.wheelAccum < 0 ? 1 : -1;
          this.wheelAccum += dir * CAMERA_WHEEL_THRESHOLD;
          steps += 1;
        }
        if (steps === 0) return;
        this.adjustZoom(dir * steps);
      },
      { passive: false },
    );

    this.mapSelect.addEventListener('change', () => {
      const value = this.mapSelect.value;
      if (isBiomePresetId(value)) this.loadMap(value);
      this.blurActiveControl();
    });
    this.profileSelect.addEventListener('change', () => {
      const value = this.profileSelect.value as UnitBlueprint['profile'];
      if (value in CHASSIS_MODELS) this.setProfile(value);
      this.blurActiveControl();
    });
    this.resetBtn.addEventListener('click', () => {
      this.resetBattle();
      this.blurActiveControl();
    });
    this.pauseBtn.addEventListener('click', () => {
      this.togglePause();
      this.blurActiveControl();
    });
    this.soundCheck.addEventListener('change', () => {
      this.soundEnabled = this.soundCheck.checked;
      if (this.soundEnabled) {
        this.ensureAudio();
        this.applyMasterVolumes();
        this.syncMapMusic();
        this.syncBattleMusic();
      } else if (this.audio) {
        this.audio.chassis.stopAll(true);
        this.audio.weapon.stopAll(true);
        this.audio.turret.stopAll(true);
        this.audio.base.stopAll();
        this.audio.outcome.stopAll();
        this.audio.wall.stopAll();
        this.audio.tankCombat.stopAll();
        this.audio.mapMusic.stop();
        this.battleMusic?.pause();
      }
      this.blurActiveControl();
    });
    this.enemyFireCheck.addEventListener('change', () => this.blurActiveControl());
    this.debugCheck.addEventListener('change', () => {
      this.debug = this.debugCheck.checked;
      this.blurActiveControl();
    });
    this.detectorSelect.addEventListener('change', () => {
      const value = this.detectorSelect.value;
      const kind: DetectorKind | null = value === 'infrared' || value === 'radar' ? value : null;
      this.setDetector(kind);
      this.blurActiveControl();
    });
    this.texMapCheck.addEventListener('change', () => {
      this.texturedMapEnabled = this.texMapCheck.checked;
      this.mapBase = this.renderMapBaseCanvas();
      this.blurActiveControl();
    });
    this.battleMusicSelect.addEventListener('change', () => {
      this.setBattleMusic(this.battleMusicSelect.value);
      this.blurActiveControl();
    });
  }

  /** 面板控件操作后移除焦点，避免后续 WASD / 空格 被表单控件截获 */
  private blurActiveControl(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
  }

  private readonly onWindowPointerDown = (): void => {
    if (!this.active) return;
    this.ensureAudio();
  };

  private readonly onWindowPointerUp = (): void => {
    if (!this.active) return;
    this.mouseDown = false;
  };

  private readonly onBlur = (): void => {
    this.pressed.clear();
    this.mouseDown = false;
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.active || isEditableTarget(ev.target)) return;
    if (ev.code === 'Space' || ev.code.startsWith('Arrow')) ev.preventDefault();
    this.pressed.add(ev.code);
    this.ensureAudio();
    if (ev.repeat) return;
    if (ev.code === 'KeyR') this.resetBattle();
    else if (ev.code === 'KeyP') this.togglePause();
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    if (!this.active) return;
    this.pressed.delete(ev.code);
  };

  private resetBattle(): void {
    if (this.online) return;
    this.sim.reset();
    // 重置后恢复被炸毁的墙体 / 清除弹痕与残骸贴花：重新渲染地图底图
    this.wallFx.reset();
    this.wallDamageLevels.clear();
    this.pendingWallDestroyWeapons.clear();
    this.wallGeometries = new Map(this.sim.map.walls.map((w) => [w.id, w]));
    this.mapBase = this.renderMapBaseCanvas();
    this.minimap.resetSweep();
    this.afterUnitRebuilt();
    // 重置战场 = 重新加入战斗：双方停机坪再次播放部署序列 + 横幅
    this.triggerDeployFx();
  }

  /** 战斗开始 / 重置：双方停机坪播放「加入战斗」部署入场序列 + 顶部 ENGAGE 横幅 */
  private triggerDeployFx(): void {
    const p = this.sim.playerSim;
    const e = this.sim.enemySim;
    this.spawnSequences = [
      { kind: 'deploy', side: 'player', x: p.x, y: p.y, age: 0, life: SPAWN_FEEDBACK.deploySequenceLife },
      { kind: 'deploy', side: 'enemy', x: e.x, y: e.y, age: 0, life: SPAWN_FEEDBACK.deploySequenceLife },
    ];
    this.spawnBanner = { kind: 'deploy', age: 0, life: SPAWN_FEEDBACK.deployBannerLife };
  }

  private togglePause(): void {
    if (this.online) return;
    this.paused = !this.paused;
    this.pauseBtn.textContent = this.paused ? '继续 (P)' : '暂停 (P)';
  }

  /* ───────────────────────── 音频 ───────────────────────── */

  private ensureAudio(): void {
    if (this.audioUnlocked || !this.soundEnabled) return;
    this.audioUnlocked = true;
    const audio = this.getAudio();
    void Promise.all([
      audio.chassis.unlock(),
      audio.weapon.unlock(),
      audio.turret.unlock(),
      audio.base.unlock(),
      audio.outcome.unlock(),
      audio.wall.unlock(),
      audio.tankCombat.unlock(),
      audio.mapMusic.unlock(),
    ])
      .then(() => {
        this.applyMasterVolumes();
        this.setupTurretVoices();
        this.syncMapMusic();
        this.syncBattleMusic();
      })
      .catch(() => {
        // 音频不可用时静默降级为无声运行
      });
  }

  private getAudio(): NonNullable<GameApp['audio']> {
    if (!this.audio) {
      this.audio = {
        chassis: new ChassisAudioEngine(),
        weapon: new WeaponAudioPlayer(),
        turret: new TurretAudioPlayer(),
        base: new BaseDefenseAudioPlayer(),
        outcome: new OutcomeAudioPlayer(),
        wall: new WallAudioPlayer(),
        tankCombat: new TankCombatAudioPlayer(),
        mapMusic: new MapMusicPlayer({ volume: 0.42 }),
      };
    }
    return this.audio;
  }

  private applyMasterVolumes(): void {
    if (!this.audio) return;
    const volume = this.soundEnabled ? 1 : 0;
    this.audio.chassis.setMasterVolume(0.8 * volume);
    this.audio.weapon.setMasterVolume(0.85 * volume);
    this.audio.turret.setMasterVolume(0.85 * volume);
    this.audio.base.setMasterVolume(0.85 * volume);
    this.audio.outcome.setMasterVolume(OUTCOME_GAME_MIX.masterVolume * volume);
    this.audio.wall.setMasterVolume(0.85 * volume);
    this.audio.tankCombat.setMasterVolume(0.85 * volume);
    this.audio.mapMusic.setVolume(0.42 * volume);
    if (this.battleMusic) this.battleMusic.volume = clamp(0.5 * volume, 0, 1);
  }

  /** 同步地图环境音乐：音效开启且已解锁时播放当前地图曲目（切图自动淡入淡出） */
  private syncMapMusic(): void {
    const audio = this.audio;
    if (!audio || !this.audioUnlocked) return;
    if (!this.soundEnabled) {
      audio.mapMusic.stop();
      return;
    }
    audio.mapMusic.setVolume(0.42);
    void audio.mapMusic.play(this.biome).catch(() => {
      // 环境音乐加载失败不影响游戏运行
    });
  }

  /** 切换战斗音乐（空字符串 = 关闭）；使用 public/assets/maps/battle-redesign 下的烘焙 WAV 循环播放 */
  private setBattleMusic(id: string): void {
    if (!id) {
      this.battleTrackId = '';
      if (this.battleMusic) {
        this.battleMusic.pause();
        this.battleMusic.removeAttribute('src');
      }
      return;
    }
    if (!this.battleMusic) {
      const el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      el.volume = this.soundEnabled ? 0.5 : 0;
      this.battleMusic = el;
    }
    if (this.battleTrackId !== id) {
      this.battleTrackId = id;
      this.battleMusic.src = `./assets/maps/battle-redesign/${id}.wav`;
      this.battleMusic.currentTime = 0;
    }
    this.applyMasterVolumes();
    if (this.soundEnabled) {
      void this.battleMusic.play().catch(() => {
        // 浏览器未允许自动播放时等待下一次用户点击（ensureAudio 会再次尝试）
      });
    }
  }

  /** 同步战斗音乐：音效开启且已解锁时，若已选曲目则播放 */
  private syncBattleMusic(): void {
    if (!this.audioUnlocked) return;
    if (!this.soundEnabled) {
      this.battleMusic?.pause();
      return;
    }
    if (this.battleMusic && this.battleTrackId) {
      this.applyMasterVolumes();
      void this.battleMusic.play().catch(() => {});
    }
  }

  private voiceKey(slotIndex: number): string {
    return `player-slot-${slotIndex}`;
  }

  private setupTurretVoices(): void {
    if (!this.audio || !this.audioUnlocked) return;
    const player = this.sim.player;
    for (const turret of player.turrets) {
      if (!turret.turretSpec) continue;
      const slotConn = player.assembled.connection.slots[turret.slotIndex];
      this.audio.turret.upsertVoice(
        this.voiceKey(turret.slotIndex),
        turret.turretSpec,
        slotConn?.allocatedPower ?? 0.6,
      );
    }
  }

  private updateAudio(fireHeld: boolean): void {
    if (!this.audioUnlocked || !this.soundEnabled || !this.audio) return;
    const audio = this.audio;
    const sim = this.sim;
    const player = sim.player;
    const chassisId = player.blueprint.profile;

    if (this.paused || !player.alive || this.sim.baseBattle.isOver) {
      audio.chassis.setDrive(chassisId, false, { running: false });
      for (const turret of player.turrets) {
        if (turret.weapon) audio.weapon.setTriggerHeld(turret.weapon.id, false);
        if (turret.turretSpec) audio.turret.setTargetOmega(this.voiceKey(turret.slotIndex), 0);
      }
      return;
    }

    const maxSpeed = Math.max(0.05, player.assembled.summary.maxSpeed);
    const maxTurn = Math.max(0.05, player.assembled.summary.maxTurnSpeed);
    const motion: ChassisMotionState = {
      running: true,
      throttle: clamp(this.lastIntent.drive, -1, 1),
      speed: clamp(sim.playerSim.hullV / maxSpeed, -1, 1),
      turn: clamp(sim.playerSim.hullOmega / maxTurn, -1, 1),
      coreSpec: player.blueprint.coreSpec,
      armorLevel: player.armorLevel,
    };
    audio.chassis.setDrive(chassisId, true, motion);

    for (const turret of player.turrets) {
      const ts = sim.playerSim.turrets.find((t) => t.slotIndex === turret.slotIndex);
      if (turret.turretSpec) {
        audio.turret.setTargetOmega(this.voiceKey(turret.slotIndex), ts?.omega ?? 0);
      }
      if (turret.weapon) {
        audio.weapon.setTriggerHeld(turret.weapon.id, fireHeld);
      }
    }
  }

  /* ───────────────────────── 主循环 ───────────────────────── */

  private readonly tick = (now: number): void => {
    if (!this.active) return;
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(rawDt, 0, 0.05);
    if (rawDt > 1e-4) this.fps = this.fps * 0.92 + (1 / rawDt) * 0.08;

    this.resizeCanvas();

    const intent = resolveChassisIntent(this.pressed, this.bindings, 'wasd');
    this.lastIntent = intent;
    const fireHeld = this.mouseDown || this.pressed.has(this.bindings.fire);
    // 探测器键统一走操控方案绑定（默认 F，可在操控展示台改键）；留空表示未绑定
    const detectorKey = this.bindings.detector;
    const detectorHeld = detectorKey !== '' && this.pressed.has(detectorKey);

    if (!this.paused) {
      const cellPx = CELL * this.zoom;
      const mouseAim = this.pointerInside
        ? { x: this.cam.x + this.mouseCss.x / cellPx, y: this.cam.y + this.mouseCss.y / cellPx }
        : null;
      this.mouseWorld.x = this.cam.x + this.mouseCss.x / cellPx;
      this.mouseWorld.y = this.cam.y + this.mouseCss.y / cellPx;
      if (this.online) {
        this.online.tick(dt, {
          intent,
          mouseAim,
          fireHeld,
          detectorHeld,
        });
      } else {
        this.sim.step({
          dt,
          chassisIntent: intent,
          mouseAim,
          fireHeld,
          enemyFire: this.enemyFireCheck.checked,
          detectorHeld,
        });
        this.handleEvents(this.sim.drainEvents());
        this.stepEffects(dt);
      }
    }
    // 镜头与视角缩放（暂停时也允许平滑缩放 / 回到默认视野）
    this.updateCamera(dt, intent, fireHeld, detectorHeld);

    this.updateAudio(fireHeld);
    this.render();
    // 雷达小地图独立于暂停状态持续推进，保证扫描动画持续运行
    this.updateMinimap(dt);

    this.uiAccum += dt;
    if (this.uiAccum >= 0.1) {
      this.uiAccum = 0;
      this.updateReadout();
    }

    this.rafId = requestAnimationFrame(this.tick);
  };

  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    this.dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    this.viewW = w;
    this.viewH = h;
    const bw = Math.round(w * this.dpr);
    const bh = Math.round(h * this.dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    // 小地图保持固定的默认视野比例（不随主地图视角缩放变化）
    this.syncMinimapViewport();
  }

  /** 小地图固定视野：按 1.0× 默认视野的宽高比与尺寸计算，不随主地图缩放变化 */
  private syncMinimapViewport(): void {
    this.minimap.setViewport(this.viewW / CELL, this.viewH / CELL);
  }

  /**
   * 镜头与地图视角缩放（参考操控展示台）：
   * - 滚轮 / 按钮在 0.41× 最小视野 ～ 2.4× 间平滑缩放；放大后镜头平滑跟随坦克并钳制在地图边界内；
   * - 阵亡瞬间进入「直升机视角」运镜：原地升高拉远 → 保持航拍高度巡航飞向己方基地 → 在基地上空降落，
   *   随后焦点稳定在基地停机坪读秒；复活瞬间坦克就在停机坪，焦点无跳变；
   * - 坦克静止、停火且无操作输入约 2.8 秒后，放大状态自动平滑回到默认 1.0× 视野；
   *   主动缩小到 1.0× 以下看更远视野时保持不变，不会被自动拉回；
   * - 滚轮操作后有 1.2 秒保护时间，不会刚放大就被收回。
   */
  private updateCamera(dt: number, intent: ChassisIntent, fireHeld: boolean, detectorHeld: boolean): void {
    const ps = this.sim.playerSim;
    const playerDead = !this.sim.player.alive;
    // 阵亡瞬间启动直升机运镜；运镜期间相机完全由轨迹驱动，不跑普通跟随 / 缩放逻辑
    if (this.playerWasAlive && playerDead) this.beginRespawnCamera();
    this.playerWasAlive = this.sim.player.alive;
    if (this.respawnCam) {
      this.stepRespawnCamera(dt);
      return;
    }
    // 读秒阶段（运镜结束后）：焦点稳定在基地停机坪；复活后焦点自然回到坦克
    const focus = playerDead ? this.sim.baseBattle.getSpawn('player') : ps;
    this.zoomHold = Math.max(0, this.zoomHold - dt);
    const busy =
      intent.drive !== 0 ||
      intent.turn !== 0 ||
      fireHeld ||
      detectorHeld ||
      Math.abs(ps.hullV) > 0.08 ||
      Math.abs(ps.hullOmega) > 0.03 ||
      ps.turrets.some((t) => Math.abs(t.omega) > 0.06);
    if (busy) {
      this.zoomIdle = 0;
      if (this.zoomAutoReturn) {
        this.zoomAutoReturn = false;
        this.targetZoom = this.zoom;
      }
    } else if (this.zoomAutoReturn) {
      this.zoomIdle = 0;
    } else if (this.zoomHold > 0) {
      this.zoomIdle = 0;
    } else if (this.targetZoom > CAMERA_DEFAULT_ZOOM + 1e-4) {
      // 只有放大超过默认视野时才自动回正；主动缩小看更远视野（< 1.0×）不回弹
      this.zoomIdle += dt;
      if (this.zoomIdle >= CAMERA_AUTO_RETURN_DELAY) {
        this.zoomAutoReturn = true;
        this.targetZoom = CAMERA_DEFAULT_ZOOM;
      }
    }

    this.targetZoom = clamp(this.targetZoom, CAMERA_MIN_ZOOM, CAMERA_MAX_ZOOM);
    const zoomRate = this.zoomAutoReturn ? 6 : 14;
    const diff = this.targetZoom - this.zoom;
    if (Math.abs(diff) < 0.0015) {
      this.zoom = this.targetZoom;
    } else {
      this.zoom += diff * (1 - Math.exp(-zoomRate * dt));
    }
    if (this.zoomAutoReturn && this.zoom <= CAMERA_DEFAULT_ZOOM + 0.0015) {
      this.zoom = CAMERA_DEFAULT_ZOOM;
      this.zoomAutoReturn = false;
    }

    const viewCellsW = this.viewW / (CELL * this.zoom);
    const viewCellsH = this.viewH / (CELL * this.zoom);
    const tx = this.clampCamAxis(focus.x - viewCellsW / 2, this.map.width, viewCellsW);
    const ty = this.clampCamAxis(focus.y - viewCellsH / 2, this.map.height, viewCellsH);
    const k = 1 - Math.exp(-8 * dt);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
  }

  /** 阵亡瞬间：记录直升机航拍的起点（当前镜头中心）与终点（己方基地停机坪），冻结普通跟随 / 缩放 */
  private beginRespawnCamera(): void {
    const spawn = this.sim.baseBattle.getSpawn('player');
    const zoom = Math.max(this.zoom, 1e-6);
    const viewCellsW = this.viewW / (CELL * zoom);
    const viewCellsH = this.viewH / (CELL * zoom);
    this.respawnCam = {
      age: 0,
      fromX: this.cam.x + viewCellsW / 2,
      fromY: this.cam.y + viewCellsH / 2,
      fromZoom: this.zoom,
      toX: spawn.x,
      toY: spawn.y,
      heliZoom: Math.min(this.zoom, RESPAWN_CAM_ZOOM),
    };
    this.zoomAutoReturn = false;
    this.targetZoom = this.zoom;
    this.zoomIdle = 0;
    this.zoomHold = 0;
  }

  /**
   * 阵亡「直升机视角」运镜步进：
   * ① 升高（0–0.4s）：焦点保持阵亡位置，视野拉远到航拍倍率（俯瞰战场）；
   * ② 巡航（0.4–1.1s）：保持航拍高度，沿带侧向弧线的航线飞向基地停机坪；
   * ③ 降落（1.1–1.56s）：焦点停在停机坪，视野拉近回默认 1.0×，随后交给基地读秒。
   */
  private stepRespawnCamera(dt: number): void {
    const cam = this.respawnCam;
    if (!cam) return;
    cam.age += dt;
    const total = RESPAWN_CAM_RISE_TIME + RESPAWN_CAM_FLY_TIME + RESPAWN_CAM_LAND_TIME;
    const t = clamp(cam.age, 0, total);
    let focusX: number;
    let focusY: number;
    let zoom: number;
    if (t <= RESPAWN_CAM_RISE_TIME) {
      const u = smooth01(t / RESPAWN_CAM_RISE_TIME);
      zoom = cam.fromZoom + (cam.heliZoom - cam.fromZoom) * u;
      focusX = cam.fromX;
      focusY = cam.fromY;
    } else if (t <= RESPAWN_CAM_RISE_TIME + RESPAWN_CAM_FLY_TIME) {
      const u = (t - RESPAWN_CAM_RISE_TIME) / RESPAWN_CAM_FLY_TIME;
      const e = easeInOutCubic01(u);
      const dx = cam.toX - cam.fromX;
      const dy = cam.toY - cam.fromY;
      const len = Math.hypot(dx, dy) || 1;
      const bend = Math.sin(Math.PI * u) * RESPAWN_CAM_BEND_CELLS;
      zoom = cam.heliZoom;
      focusX = cam.fromX + dx * e + (-dy / len) * bend;
      focusY = cam.fromY + dy * e + (dx / len) * bend;
    } else {
      const u = clamp((t - RESPAWN_CAM_RISE_TIME - RESPAWN_CAM_FLY_TIME) / RESPAWN_CAM_LAND_TIME, 0, 1);
      const e = easeInOutCubic01(u);
      zoom = cam.heliZoom + (CAMERA_DEFAULT_ZOOM - cam.heliZoom) * e;
      focusX = cam.toX;
      focusY = cam.toY;
    }
    this.zoom = clamp(zoom, CAMERA_MIN_ZOOM, CAMERA_MAX_ZOOM);
    const viewCellsW = this.viewW / (CELL * this.zoom);
    const viewCellsH = this.viewH / (CELL * this.zoom);
    this.cam.x = this.clampCamAxis(focusX - viewCellsW / 2, this.map.width, viewCellsW);
    this.cam.y = this.clampCamAxis(focusY - viewCellsH / 2, this.map.height, viewCellsH);
    if (cam.age >= total) {
      this.zoom = CAMERA_DEFAULT_ZOOM;
      this.targetZoom = CAMERA_DEFAULT_ZOOM;
      this.respawnCam = null;
    }
  }

  private clampCamAxis(raw: number, size: number, viewSize: number): number {
    if (size <= viewSize) return (size - viewSize) / 2;
    return clamp(raw, 0, size - viewSize);
  }

  private snapCamera(): void {
    // 阵亡时镜头停在基地停机坪（读秒构图），存活时跟随坦克
    const focus = this.sim.player.alive ? this.sim.playerSim : this.sim.baseBattle.getSpawn('player');
    const viewCellsW = this.viewW / (CELL * this.zoom);
    const viewCellsH = this.viewH / (CELL * this.zoom);
    this.cam.x = this.clampCamAxis(focus.x - viewCellsW / 2, this.map.width, viewCellsW);
    this.cam.y = this.clampCamAxis(focus.y - viewCellsH / 2, this.map.height, viewCellsH);
  }

  /* ───────────────────────── 事件 → 视觉/音频反馈 ───────────────────────── */

  private handleEvents(events: SimEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'shot':
          this.sparks.push({ x: ev.x, y: ev.y, age: 0, life: 0.09, color: '#fef08a', size: 5 });
          this.spawnConvergeFx(ev.owner, ev.slotIndex);
          break;
        case 'reloadStart':
          if (ev.owner === 'player' && this.audio && this.audioUnlocked && this.soundEnabled) {
            const turret = this.sim.player.turrets.find((t) => t.slotIndex === ev.slotIndex);
            this.audio.turret.triggerReload(
              this.voiceKey(ev.slotIndex),
              turret?.turretSpec ?? ev.reloadTime,
            );
          }
          break;
        case 'hitWall': {
          const wallState = ev.wallId ? this.sim.wallStates.get(ev.wallId) : undefined;
          if (wallState) {
            if (ev.destroyed) {
              // 这一发直接打毁：记录击毁武器，由随后的 wallDestroyed 统一生成崩塌美术与残骸贴花
              this.pendingWallDestroyWeapons.set(wallState.id, ev.weaponId);
            } else {
              // 受击美术：材质专属碎屑 / 粉尘 / 火星 + 命中点弹痕；掉血跨过 2/3、1/3 阈值时切换受损贴图
              const outcome = this.wallFx.registerHit({
                wallId: wallState.id,
                wallType: wallState.wallId,
                weaponId: ev.weaponId,
                x: ev.x,
                y: ev.y,
                dirX: ev.dirX,
                dirY: ev.dirY,
                damage: ev.damage,
                hpAfter: ev.hpAfter,
                maxHp: wallState.maxHp,
              });
              if (outcome.tierChanged) {
                this.wallDamageLevels.set(wallState.id, outcome.level);
                this.mapBase = this.renderMapBaseCanvas();
              }
            }
          } else {
            // 地图外边界 / 未知墙体：墙体命中贴图（中性灰尘土爆点 + 碎屑 + 火星）
            this.hitImpacts.push({
              kind: hitImpactKindFor(ev.penetrated, ev.blocked, true),
              x: ev.x,
              y: ev.y,
              rotation: Math.atan2(ev.dirY, ev.dirX),
              age: 0,
              life: hitImpactLife('wall'),
            });
          }
          if (ev.damage > 0) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.4,
              text: `${ev.wallName} -${Math.round(ev.damage)}`,
              color: '#fbbf24',
              age: 0,
              life: 0.8,
              big: false,
            });
          }
          // 墙体受击音效：这一发直接打毁时不播受击声，改由随后的 wallDestroyed 播完整塌毁声
          if (this.audio && this.audioUnlocked && this.soundEnabled && !ev.destroyed && wallState) {
            // 基地城墙（瓮城）走 baseAudio 专属城墙材质受击；普通地图墙体继续走 wallAudio
            const baseMaterial = wallState.id.startsWith('base-wall-')
              ? baseWallMaterialOf(wallState.wallId)
              : null;
            if (baseMaterial) {
              this.audio.base.play(
                baseWallHitClipKind(baseMaterial),
                {
                  material: baseMaterial,
                  penetrating: ev.penetrated,
                  damage: ev.damage,
                  weaponId: ev.weaponId,
                },
                baseWallHitGain(ev.weaponId),
              );
            } else {
              this.audio.wall.playHit({
                wallId: wallState.wallId,
                weaponId: ev.weaponId,
                damage: ev.damage,
                penetrated: ev.penetrated,
                blocked: ev.blocked,
              });
            }
          }
          break;
        }
        case 'wallDestroyed': {
          const state = this.sim.wallStates.get(ev.wallId);
          const geometry = this.wallGeometries.get(ev.wallId);
          if (state && geometry) {
            // 摧毁美术：清除该墙弹痕 → 材质色闪光 / 冲击环 / 沿墙崩落碎块 / 烟尘 / 火星 + 破口残骸贴花
            const weaponId = this.pendingWallDestroyWeapons.get(ev.wallId);
            this.wallFx.registerDestroyed({
              wallId: ev.wallId,
              wallType: state.wallId,
              wall: geometry,
              x: ev.x,
              y: ev.y,
              dirX: ev.dirX,
              dirY: ev.dirY,
              ...(weaponId ? { weaponId } : {}),
            });
            this.pendingWallDestroyWeapons.delete(ev.wallId);
          }
          this.wallDamageLevels.delete(ev.wallId);
          this.mapBase = this.renderMapBaseCanvas();
          this.floats.push({
            x: ev.x,
            y: ev.y - 0.9,
            text: `${ev.wallName} 被炸毁!`,
            color: '#fbbf24',
            age: 0,
            life: 1.2,
            big: true,
          });
          if (this.audio && this.audioUnlocked && this.soundEnabled && state) {
            const baseMaterial = state.id.startsWith('base-wall-')
              ? baseWallMaterialOf(state.wallId)
              : null;
            if (baseMaterial) {
              this.audio.base.play(baseWallExplodeClipKind(baseMaterial), { material: baseMaterial }, 0.92);
            } else {
              this.audio.wall.playDestroy(state.wallId, 0.95);
            }
          }
          break;
        }
        case 'hitTurret': {
          const dmg = Math.round(ev.damage);
          const turretName = ev.turretIndex === 0 ? '主炮塔' : '副炮塔';
          // 基地炮塔受击美术：基地专属爆点（缩小版）+ 炮塔殉爆爆点（destroyedNow）+ 血条闪白 / 镜头震动；
          // 玩家打敌方炮塔时准星弹出命中标记
          const turretPlacement = this.sim.baseBattle.placements[ev.target];
          this.baseFx.registerTurretHit({
            side: ev.target,
            turretIndex: ev.turretIndex,
            x: ev.x,
            y: ev.y,
            penetrated: ev.penetrated,
            blocked: ev.blocked,
            damage: ev.damage,
            destroyedNow: ev.destroyedNow,
            centerX: turretPlacement.center.x,
            centerY: turretPlacement.center.y,
          });
          if (ev.target === 'enemy') {
            this.spawnHitMarker(hitMarkerKindFor(ev.damage > 0, ev.destroyedNow));
          }
          if (ev.damage > 0) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.7,
              text: `${turretName} -${dmg}`,
              color: ev.penetrated ? '#fb923c' : '#fbbf24',
              age: 0,
              life: 0.9,
              big: ev.penetrated,
            });
          } else {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.7,
              text: ev.blocked ? `${turretName} 未击穿` : `${turretName} 无效`,
              color: '#94a3b8',
              age: 0,
              life: 0.7,
              big: false,
            });
          }
          if (ev.destroyedNow) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 1.3,
              text: `${turretName}被摧毁!`,
              color: '#fb7185',
              age: 0,
              life: 1.4,
              big: true,
            });
          }
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            const role = ev.turretIndex === 0 ? ('main' as const) : ('secondary' as const);
            if (ev.destroyedNow) {
              // 炮塔被摧毁：主炮塔（HP 1200）与副炮塔（HP 500）分别播不同体量的爆炸
              this.audio.base.play(
                role === 'main' ? 'turret-explode-main' : 'turret-explode-secondary',
                {},
                0.84,
              );
            } else {
              this.audio.base.play(
                ev.damage > 0 ? 'turret-hit-penetrate' : 'turret-hit-deflect',
                { role, penetrating: ev.penetrated, damage: dmg },
                0.68,
              );
            }
          }
          break;
        }
        case 'hitTank': {
          const dmg = Math.round(ev.damage);
          const penetrated = ev.damage > 0;
          // 受击美术：爆点贴图（击穿暖色 / 未击穿冷色）+ 坦克闪白；我方受击追加方向指示 / 红晕 / 镜头震动
          const attackerSim = ev.target === 'enemy' ? this.sim.playerSim : this.sim.enemySim;
          const incomingAngle = Math.atan2(ev.y - attackerSim.y, ev.x - attackerSim.x);
          this.spawnHitFeedback(hitImpactKindFor(ev.penetrated, ev.blocked), ev.x, ev.y, incomingAngle, ev.target, penetrated);
          if (ev.target === 'enemy') {
            // 玩家炮弹命中敌方坦克：准星处弹出命中标记（击毁 > 击穿 > 未击穿）
            this.spawnHitMarker(hitMarkerKindFor(penetrated, ev.hpAfter <= 0));
          }
          if (penetrated) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.4,
              text: `-${dmg}`,
              color: ev.penetrated ? '#34d399' : '#fbbf24',
              age: 0,
              life: 0.85,
              big: false,
            });
          } else {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.4,
              text: '未击穿',
              color: '#94a3b8',
              age: 0,
              life: 0.75,
              big: false,
            });
          }
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.tankCombat.playHit(
              { penetrating: ev.damage > 0, damage: ev.damage },
              ev.target === 'player' ? 0.92 : 0.8,
            );
          }
          break;
        }
        case 'explode': {
          // 核心殉爆：8 帧序列贴图 + 地面焦痕贴花 + 殉爆镜头震动（冲击波环满半径 = 玩法爆炸半径）
          this.explosions.push({
            x: ev.x,
            y: ev.y,
            radius: ev.radius,
            age: 0,
            life: EXPLOSION_ART_DURATION,
            side: ev.owner,
          });
          this.scorches.push({ x: ev.x, y: ev.y, radius: ev.radius, age: 0, life: 9 });
          this.addCamShake(HIT_FEEDBACK.shakeExplode * (ev.owner === 'player' ? 1 : 0.72));
          if (ev.owner === 'player') {
            this.damageVignette = Math.max(this.damageVignette, HIT_FEEDBACK.vignetteLife * 1.4);
          }
          for (let i = 0; i < 36; i += 1) {
            const a = (i / 36) * Math.PI * 2 + Math.random() * 0.2;
            const dist = ev.radius * (0.3 + Math.random() * 0.65);
            this.sparks.push({
              x: ev.x + Math.cos(a) * dist,
              y: ev.y + Math.sin(a) * dist,
              age: 0,
              life: 0.45 + Math.random() * 0.35,
              color: i % 2 === 0 ? '#fb923c' : '#fbbf24',
              size: 7 + Math.random() * 5,
            });
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.5,
            text: ev.owner === 'player' ? '玩家核心殉爆!' : '敌方核心殉爆!',
            color: ev.owner === 'player' ? '#fb7185' : '#34d399',
            age: 0,
            life: 1.4,
            big: true,
          });
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.tankCombat.playExplosion(
              { coreEnergy: ev.coreEnergy, blastRadius: ev.radius },
              ev.owner === 'player' ? 0.98 : 0.92,
            );
          }
          break;
        }
        case 'blastHit':
          if (ev.damage > 0) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 1.1,
              text: `殉爆 -${Math.round(ev.damage)}`,
              color: '#fb7185',
              age: 0,
              life: 1.2,
              big: true,
            });
          }
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.tankCombat.playBlastHit(
              { damage: ev.damage },
              ev.target === 'player' ? 0.9 : 0.8,
            );
          }
          break;
        case 'hitDetector': {
          const dmg = Math.round(ev.damage);
          // 受击爆点贴图；玩家打敌方探测器时准星弹出命中标记
          const detImpactKind = hitImpactKindFor(ev.penetrated, ev.blocked);
          const detAttackerSim = ev.target === 'enemy' ? this.sim.playerSim : this.sim.enemySim;
          this.hitImpacts.push({
            kind: detImpactKind,
            x: ev.x,
            y: ev.y,
            rotation: Math.atan2(ev.y - detAttackerSim.y, ev.x - detAttackerSim.x),
            age: 0,
            life: hitImpactLife(detImpactKind),
          });
          if (ev.target === 'enemy') {
            this.spawnHitMarker(hitMarkerKindFor(ev.damage > 0, ev.destroyed));
          }
          if (ev.damage > 0) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.5,
              text: `探测器 -${dmg}`,
              color: ev.penetrated ? '#fbbf24' : '#fdba74',
              age: 0,
              life: 0.85,
              big: false,
            });
          } else {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.5,
              text: '探测器 未击穿',
              color: '#94a3b8',
              age: 0,
              life: 0.75,
              big: false,
            });
          }
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.tankCombat.playHit(
              { penetrating: ev.damage > 0, damage: ev.damage },
              ev.target === 'player' ? 0.5 : 0.42,
            );
          }
          break;
        }
        case 'detectorDestroyed': {
          const color = ev.kind === 'infrared' ? '#fbbf24' : '#22d3ee';
          for (let i = 0; i < 14; i += 1) {
            const a = (i / 14) * Math.PI * 2 + Math.random() * 0.3;
            const d = 0.3 + Math.random() * 0.8;
            this.sparks.push({
              x: ev.x + Math.cos(a) * d,
              y: ev.y + Math.sin(a) * d,
              age: 0,
              life: 0.35 + Math.random() * 0.3,
              color: i % 2 === 0 ? color : '#fef08a',
              size: 4 + Math.random() * 3,
            });
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.0,
            text: ev.target === 'player' ? '我方探测器被击毁!' : '敌方探测器被击毁!',
            color: '#fbbf24',
            age: 0,
            life: 1.3,
            big: true,
          });
          break;
        }
        case 'respawn':
          // 复活美术：停机坪 8 帧复活序列 + （玩家）顶部 REDEPLOY 横幅
          this.spawnSequences.push({
            kind: 'respawn',
            side: ev.owner,
            x: ev.x,
            y: ev.y,
            age: 0,
            life: SPAWN_FEEDBACK.respawnSequenceLife,
          });
          if (ev.owner === 'player') {
            this.spawnBanner = { kind: 'respawn', age: 0, life: SPAWN_FEEDBACK.respawnBannerLife };
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.5,
            text: ev.owner === 'player' ? '玩家已重生' : '敌方已重生',
            color: '#34d399',
            age: 0,
            life: 1.1,
            big: false,
          });
          break;
        case 'lethal':
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.2,
            text: '坠入致命地形!',
            color: '#f87171',
            age: 0,
            life: 1.2,
            big: false,
          });
          break;
        case 'baseShot': {
          const recoil = this.baseTurretRecoil[ev.owner];
          if (recoil) recoil[ev.turretIndex] = 1;
          const isMain = ev.turretIndex === 0;
          this.sparks.push({
            x: ev.x,
            y: ev.y,
            age: 0,
            life: isMain ? 0.12 : 0.07,
            color: isMain ? '#fef08a' : '#fde68a',
            size: isMain ? 6 : 3.5,
          });
          if (isMain && this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.base.play('fire', {}, 0.55);
          }
          break;
        }
        case 'hitBase': {
          const dmg = Math.round(ev.damage);
          // 基地受击美术：核心尺度爆点（击穿暖色 / 未击穿冷色护盾涟漪）+ 血条闪白 + 镜头震动 +
          // 受损档位跃迁检测（跨过 70% / 40% / 15% 时触发受损 / 重创 / 濒毁跃迁）；
          // 玩家打敌方基地时准星弹出命中标记
          const basePlacement = this.sim.baseBattle.placements[ev.target];
          const baseState = this.sim.baseBattle.bases[ev.target];
          const baseHitResult = this.baseFx.registerBaseHit({
            side: ev.target,
            x: ev.x,
            y: ev.y,
            centerX: basePlacement.center.x,
            centerY: basePlacement.center.y,
            penetrated: ev.penetrated,
            blocked: ev.blocked,
            damage: ev.damage,
            hpAfter: ev.hpAfter,
            maxHp: baseState.maxHp,
            alive: baseState.alive,
          });
          if (baseHitResult.breach) {
            const breachText =
              baseHitResult.breach === 1 ? '基地受损!' : baseHitResult.breach === 2 ? '基地重创!' : '基地濒毁!';
            this.floats.push({
              x: basePlacement.center.x,
              y: basePlacement.center.y - 3.0,
              text: breachText,
              color: ev.target === 'player' ? '#fb7185' : '#fbbf24',
              age: 0,
              life: 1.35,
              big: true,
            });
          }
          if (ev.target === 'enemy') {
            this.spawnHitMarker(hitMarkerKindFor(ev.damage > 0, ev.destroyedNow));
          }
          if (ev.damage > 0) {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.8,
              text: `基地 -${dmg}`,
              color: ev.penetrated ? '#fb923c' : '#fbbf24',
              age: 0,
              life: 1.0,
              big: ev.penetrated,
            });
          } else {
            this.floats.push({
              x: ev.x,
              y: ev.y - 0.8,
              text: ev.blocked ? '基地 未击穿' : '基地 无效',
              color: '#94a3b8',
              age: 0,
              life: 0.8,
              big: false,
            });
          }
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.base.play(
              ev.damage > 0 ? 'hit-penetrate' : 'hit-deflect',
              { penetrating: ev.penetrated, damage: dmg },
              0.75,
            );
          }
          break;
        }
        case 'baseDestroyed': {
          // 基地殉爆美术：8 帧翻转书（1.04 s + 末帧淡出 0.24 s）+ 永久殉爆焦痕 + 强镜头震动（14 px / 0.7 s）
          this.baseFx.registerBaseDestroyed({ side: ev.side, x: ev.x, y: ev.y });
          if (ev.side === 'player') {
            this.damageVignette = Math.max(this.damageVignette, HIT_FEEDBACK.vignetteLife * 1.8);
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 2.2,
            text: ev.side === 'player' ? '我方基地被毁!' : '敌方基地被毁!',
            color: ev.side === 'player' ? '#fb7185' : '#34d399',
            age: 0,
            life: 1.8,
            big: true,
          });
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.base.play('destroyed', {}, 0.85);
            // 终局爆炸层：与既有基地终局音分层叠加，补足主爆轰、立体声冲击波与长尾余震
            this.audio.outcome.play('base-explosion', {}, OUTCOME_GAME_MIX.explosionGain);
          }
          break;
        }
        case 'baseOverload': {
          // 总攻阶段：双方基地进入过载（防御炮塔停机 + 核心熔毁），提示玩家抓紧输出
          this.floats.push({
            x: this.sim.playerSim.x,
            y: this.sim.playerSim.y - 3.0,
            text: '总攻阶段 · 基地过载!',
            color: '#fbbf24',
            age: 0,
            life: 2.2,
            big: true,
          });
          break;
        }
        case 'victory': {
          this.floats.push({
            x: this.sim.playerSim.x,
            y: this.sim.playerSim.y - 2.4,
            text: ev.winner === 'player' ? '胜利!' : ev.winner === 'enemy' ? '失败…' : '同归于尽 · 平局',
            color: ev.winner === 'player' ? '#34d399' : ev.winner === 'enemy' ? '#fb7185' : '#fbbf24',
            age: 0,
            life: 2.0,
            big: true,
          });
          // 玩家胜利：等基地爆炸的主爆轰炸开后，延迟进入 D 大调终局号角
          if (ev.winner === 'player' && this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.outcome.play('victory', {}, OUTCOME_GAME_MIX.victoryGain, OUTCOME_VICTORY_DELAY_SEC);
          }
          break;
        }
      }
    }
  }

  /**
   * 受击反馈统一入口（美术：src/hitArt）：
   * 命中点生成爆点贴图（击穿暖色 / 未击穿冷色 / 墙体中性灰）；受击坦克闪白；
   * 受击方为玩家时追加：受击方向指示（指向攻击来源）+ 屏幕红晕 + 镜头震动。
   */
  private spawnHitFeedback(
    kind: HitArtKind,
    x: number,
    y: number,
    rotation: number,
    victim: TankKey | null,
    penetrated: boolean,
  ): void {
    this.hitImpacts.push({ kind, x, y, rotation, age: 0, life: hitImpactLife(kind) });
    if (victim) {
      this.tankHitFlash[victim] = HIT_FEEDBACK.tankFlashLife;
      this.addCamShake(hitShakeAmplitude(penetrated) * (victim === 'player' ? 1 : 0.55));
    }
    if (victim === 'player') {
      const me = this.sim.playerSim;
      const attacker = this.sim.enemySim;
      this.damageDirections.push({
        angle: Math.atan2(attacker.y - me.y, attacker.x - me.x),
        age: 0,
        life: HIT_FEEDBACK.directionLife,
        strong: penetrated,
      });
      this.damageVignette = Math.max(
        this.damageVignette,
        penetrated ? HIT_FEEDBACK.vignetteLife : HIT_FEEDBACK.vignetteLife * 0.6,
      );
    }
  }

  /** 玩家炮弹命中敌方目标：在准星处弹出命中标记（击毁 > 击穿 > 未击穿） */
  private spawnHitMarker(kind: HitMarkerKind): void {
    const x = this.pointerInside ? this.mouseWorld.x : this.sim.playerSim.x;
    const y = this.pointerInside ? this.mouseWorld.y : this.sim.playerSim.y;
    this.hitMarkers.push({ kind, x, y, age: 0, life: hitMarkerLife(kind) });
  }

  /** 镜头震动：取剩余幅度与新增幅度的较大值，重新开始衰减 */
  private addCamShake(amp: number): void {
    const remaining =
      this.camShake.age < this.camShake.life
        ? this.camShake.amp * (1 - this.camShake.age / this.camShake.life)
        : 0;
    this.camShake = { age: 0, life: HIT_FEEDBACK.shakeLife, amp: Math.max(remaining, amp) };
  }

  private stepEffects(dt: number): void {
    this.wallFx.update(dt);
    // 基地受击 / 阶段跃迁 / 殉爆 / 环境战损控制器：按双方基地当前档位持续生成烟团、余烬与阵营色电弧
    {
      const baseBattleNow = this.sim.baseBattle;
      if (baseBattleNow.active) {
        const sources: BaseAmbientSource[] = BASE_SIDES.map((side) => {
          const placement = baseBattleNow.placements[side];
          const state = baseBattleNow.bases[side];
          return {
            side,
            x: placement.center.x,
            y: placement.center.y,
            level: baseDamageLevel(state.hp, state.maxHp, state.alive),
            alive: state.alive,
          };
        });
        this.baseFx.update(dt, sources);
      } else {
        this.baseFx.update(dt);
      }
    }
    for (const sp of this.sparks) sp.age += dt;
    this.sparks = this.sparks.filter((sp) => sp.age < sp.life);
    for (const f of this.floats) f.age += dt;
    this.floats = this.floats.filter((f) => f.age < f.life);
    // 核心殉爆序列帧 / 焦痕贴花 / 受击反馈计时
    for (const e of this.explosions) e.age += dt;
    this.explosions = this.explosions.filter((e) => e.age < e.life);
    for (const s of this.scorches) s.age += dt;
    this.scorches = this.scorches.filter((s) => s.age < s.life);
    for (const h of this.hitImpacts) h.age += dt;
    this.hitImpacts = this.hitImpacts.filter((h) => h.age < h.life);
    for (const m of this.hitMarkers) m.age += dt;
    this.hitMarkers = this.hitMarkers.filter((m) => m.age < m.life);
    for (const d of this.damageDirections) d.age += dt;
    this.damageDirections = this.damageDirections.filter((d) => d.age < d.life);
    // 加入战斗 / 复活序列与顶部横幅计时
    for (const fx of this.spawnSequences) fx.age += dt;
    this.spawnSequences = this.spawnSequences.filter((fx) => fx.age < fx.life);
    if (this.spawnBanner) {
      this.spawnBanner.age += dt;
      if (this.spawnBanner.age >= this.spawnBanner.life) this.spawnBanner = null;
    }
    if (this.tankHitFlash.player > 0) this.tankHitFlash.player = Math.max(0, this.tankHitFlash.player - dt);
    if (this.tankHitFlash.enemy > 0) this.tankHitFlash.enemy = Math.max(0, this.tankHitFlash.enemy - dt);
    if (this.damageVignette > 0) this.damageVignette = Math.max(0, this.damageVignette - dt);
    if (this.camShake.age < this.camShake.life) this.camShake.age += dt;
    for (const side of BASE_SIDES) {
      const arr = this.baseTurretRecoil[side];
      if (!arr) continue;
      for (let i = 0; i < arr.length; i += 1) arr[i] = Math.max(0, (arr[i] ?? 0) - dt * 4);
    }

    // 微自动吸附：检测“进入 / 离开吸附区”的瞬间，在准星处生成一次涟漪脉冲
    const mouseAim = this.pointerInside ? { x: this.mouseWorld.x, y: this.mouseWorld.y } : null;
    const leadSlot = this.sim.player.turrets[0]?.slotIndex ?? 0;
    const assist = this.sim.player.alive ? this.sim.playerAssistedAim(leadSlot, mouseAim) : null;
    const snapActive = !!(assist && assist.active && assist.pull > 1e-4);
    if (snapActive && assist) {
      this.lastSnapPoint = { x: assist.x, y: assist.y };
      if (!this.snapWasActive) {
        this.assistRipples.push({ x: assist.x, y: assist.y, age: 0, life: 0.36, color: '#fde047', strong: true });
      }
    } else if (this.snapWasActive) {
      this.assistRipples.push({ x: this.lastSnapPoint.x, y: this.lastSnapPoint.y, age: 0, life: 0.24, color: '#94a3b8', strong: false });
    }
    this.snapWasActive = snapActive;
    for (const rp of this.assistRipples) rp.age += dt;
    this.assistRipples = this.assistRipples.filter((rp) => rp.age < rp.life);
    for (const fx of this.convergeFx) fx.age += dt;
    this.convergeFx = this.convergeFx.filter((fx) => fx.age < fx.life);

    // 副炮台平滑转向主炮台瞄准方向：靠拢偏角按指数缓动逼近当前开火方向修正角
    for (const key of ['player', 'enemy'] as const) {
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
      const primary = tank.turrets.find((t) => t.weapon);
      if (!primary) continue;
      for (const turret of tank.turrets) {
        if (!turret.weapon || turret.slotIndex === primary.slotIndex) continue;
        const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex);
        if (!ts) continue;
        let target = 0;
        if (tank.alive) {
          target = this.sim.weaponFiringAngle(key, turret.slotIndex) - ts.angle;
          while (target > Math.PI) target -= Math.PI * 2;
          while (target < -Math.PI) target += Math.PI * 2;
        }
        const id = `${key}:${turret.slotIndex}`;
        const prev = this.secondaryAimOffset.get(id) ?? 0;
        const next = prev + (target - prev) * (1 - Math.exp(-10 * dt));
        this.secondaryAimOffset.set(id, Math.abs(next) < 1e-4 && Math.abs(target) < 1e-4 ? 0 : next);
      }
    }
  }

  /**
   * 副炮开火瞬间生成“向主炮靠拢”的炮管回弹动画：
   * 记录靠拢修正角，由 drawTank 叠加在副炮台的靠拢偏角上（主武器开火不触发）。
   */
  private spawnConvergeFx(key: TankKey, slotIndex: number): void {
    const tank = key === 'player' ? this.sim.player : this.sim.enemy;
    const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
    const primary = tank.turrets.find((t) => t.weapon);
    if (!primary || primary.slotIndex === slotIndex) return;
    const turret = tank.turrets.find((t) => t.slotIndex === slotIndex);
    const ts = sim.turrets.find((t) => t.slotIndex === slotIndex);
    if (!turret?.weapon || !ts) return;

    const fireAngle = this.sim.weaponFiringAngle(key, slotIndex);
    let correction = fireAngle - ts.angle;
    while (correction > Math.PI) correction -= Math.PI * 2;
    while (correction < -Math.PI) correction += Math.PI * 2;
    if (Math.abs(correction) < 1e-4) return;

    this.convergeFx.push({ key, slotIndex, correction, age: 0, life: 0.46 });
  }

  /* ───────────────────────── 渲染 ───────────────────────── */

  private render(): void {
    const ctx = this.ctx;
    const { viewW, viewH, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, viewH);

    // 只裁剪绘制当前镜头可见的地图区域（离屏底图按 mapBasePxPerCell 降密，再按 CELL × 视角倍率缩放回屏幕）
    const camX = this.cam.x;
    const camY = this.cam.y;
    const cellPx = CELL * this.zoom;
    const x0 = Math.max(0, camX);
    const y0 = Math.max(0, camY);
    const x1 = Math.min(this.map.width, camX + viewW / cellPx);
    const y1 = Math.min(this.map.height, camY + viewH / cellPx);
    ctx.fillStyle = '#08101d';
    ctx.fillRect(0, 0, viewW, viewH);
    if (x1 > x0 && y1 > y0) {
      const basePx = this.mapBasePxPerCell;
      ctx.drawImage(
        this.mapBase,
        x0 * basePx,
        y0 * basePx,
        (x1 - x0) * basePx,
        (y1 - y0) * basePx,
        (x0 - camX) * cellPx,
        (y0 - camY) * cellPx,
        (x1 - x0) * cellPx,
        (y1 - y0) * cellPx,
      );
    }

    // 受击 / 殉爆镜头震动：只抖世界层，屏幕 HUD 与受击红晕不抖
    let shakeX = 0;
    let shakeY = 0;
    if (this.camShake.age < this.camShake.life && this.camShake.life > 0) {
      const k = 1 - this.camShake.age / this.camShake.life;
      const amp = this.camShake.amp * k * k;
      shakeX = Math.sin(this.camShake.age * 96) * amp;
      shakeY = Math.cos(this.camShake.age * 74) * amp * 0.7;
    }
    // 基地受击 / 阶段跃迁 / 殉爆的镜头震动（独立衰减曲线，与坦克受击震动叠加）
    const baseShake = this.baseFx.shakeOffset();
    shakeX += baseShake.x;
    shakeY += baseShake.y;

    ctx.save();
    ctx.translate(-camX * cellPx + shakeX, -camY * cellPx + shakeY);
    // 视角缩放：世界层（墙体 / 基地 / 坦克 / 探测器 / 弹道）统一按 CELL × zoom 绘制，屏幕 HUD 不受影响
    ctx.scale(this.zoom, this.zoom);

    // 墙体美术快照（本帧只取一次）：地面层 = 破口残骸贴花 + 墙面弹痕；顶层 = 闪光 / 冲击环 / 碎屑 / 烟尘 / 火星
    const wallFxSnapshot = this.wallFx.snapshot();
    paintWallFxGround(ctx, wallFxSnapshot, CELL);

    // 基地美术快照（本帧只取一次）：地面层 = 永久殉爆焦痕；顶层 = 环境烟尘 / 阶段跃迁 / 殉爆序列 / 炮塔殉爆 / 受击爆点 / 余烬 / 电弧
    const baseFxSnapshot = this.baseFx.snapshot();
    paintBaseFxGround(ctx, baseFxSnapshot, CELL);

    // 爆炸后残留的地面焦痕贴花（压在基地 / 坦克之下，前 0.35 s 淡入、最后 2.2 s 淡出）
    for (const s of this.scorches) {
      const fadeIn = clamp(s.age / 0.35, 0, 1);
      const fadeOut = clamp((s.life - s.age) / 2.2, 0, 1);
      paintExplosionScorch(ctx, {
        centerX: s.x * CELL,
        centerY: s.y * CELL,
        scale: explosionArtScaleForRadius(s.radius, CELL),
        alpha: 0.9 * fadeIn * fadeOut,
      });
    }

    // 双方基地（平台 + 核心 + 三座防御炮塔）与基地血条
    this.drawBases(ctx);

    // 加入战斗 / 复活地面信标环与阵亡倒计时环（美术：src/spawnArt；压在坦克之下、基地平台之上，保证停机坪读秒环完整可见）
    this.drawSpawnGroundFx(ctx);

    // 基地受击与爆炸顶层美术：环境烟尘 → 阶段跃迁 → 8 帧殉爆 → 炮塔殉爆 → 受击爆点 → 余烬 → 电弧
    paintBaseFxOverlay(ctx, baseFxSnapshot, CELL);

    this.drawTank(ctx, 'player');
    this.drawTank(ctx, 'enemy');

    // 坦克受击闪白（加色径向闪，画在坦克之上、殉爆序列之下）
    for (const key of ['player', 'enemy'] as const) {
      const remain = this.tankHitFlash[key];
      if (remain <= 0) continue;
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
      paintTankHitFlash(ctx, {
        centerX: sim.x * CELL,
        centerY: sim.y * CELL,
        radiusPx: tank.model.size.length * tank.cellsPerMaster * CELL * 0.82,
        side: key,
        progress: 1 - remain / HIT_FEEDBACK.tankFlashLife,
      });
    }

    // 加入战斗（部署入场）/ 复活序列帧（美术：src/spawnArt · 8 帧翻转书，绘在坦克之上、殉爆序列之下）
    for (const fx of this.spawnSequences) {
      const alpha = spawnSequenceHoldAlpha(fx.kind, fx.age);
      if (alpha <= 0.002) continue;
      const frame = spawnSequenceFrameAt(fx.kind, fx.age);
      const radiusCells =
        fx.kind === 'deploy' ? SPAWN_FEEDBACK.deploySequenceRadiusCells : SPAWN_FEEDBACK.respawnSequenceRadiusCells;
      const options = {
        centerX: fx.x * CELL,
        centerY: fx.y * CELL,
        scale: spawnArtScaleForRadius(radiusCells, CELL),
        alpha,
      };
      if (fx.kind === 'deploy') paintDeploySequenceFrame(ctx, fx.side, frame, options);
      else paintRespawnSequenceFrame(ctx, fx.side, frame, options);
    }

    // 坦克核心殉爆序列帧（8 帧 / 0.95 s，冲击波环满半径 = 玩法爆炸半径）
    for (const e of this.explosions) {
      paintExplosion(ctx, {
        centerX: e.x * CELL,
        centerY: e.y * CELL,
        scale: explosionArtScaleForRadius(e.radius, CELL),
        side: e.side,
        progress: clamp(e.age / e.life, 0, 1),
      });
    }

    // 转盘探测器扫描形态（红外扇区 + 光束 / 雷达脉冲圆波）与接触标记
    this.drawDetectorFx(ctx);

    // 飞行弹体（真实弹道贴图 + 曳光尾迹）
    const flightScale = recommendedFlightScale(CELL) * 1.35;
    for (const sh of this.sim.shells) {
      paintProjectileFlight(ctx, sh.weaponId, {
        centerX: sh.x * CELL,
        centerY: sh.y * CELL,
        scale: flightScale,
        rotation: Math.atan2(sh.vy, sh.vx),
        trailScale: 1,
        trail: true,
      });
    }

    // 火花
    for (const sp of this.sparks) {
      const t = clamp(sp.age / sp.life, 0, 1);
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x * CELL, sp.y * CELL, sp.size * (1 - t * 0.55), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 墙体受击 / 摧毁顶层美术：闪光 → 冲击环 → 烟尘 → 碎块 → 火星
    paintWallFxOverlay(ctx, wallFxSnapshot, CELL);

    // 受击爆点（击穿暖色 / 未击穿冷色 / 墙体中性灰）
    for (const h of this.hitImpacts) {
      paintHitImpact(ctx, h.kind, {
        centerX: h.x * CELL,
        centerY: h.y * CELL,
        scale: HIT_FEEDBACK.impactScale,
        rotation: h.rotation,
        progress: clamp(h.age / h.life, 0, 1),
      });
    }

    // 受击方向指示：围绕玩家坦克、指向攻击来源（被击穿更亮）
    {
      const meSim = this.sim.playerSim;
      const dirScale = (HIT_FEEDBACK.directionRadiusCells * CELL) / HIT_ART_DIRECTION.radius;
      for (const d of this.damageDirections) {
        paintHitDirection(ctx, {
          centerX: meSim.x * CELL,
          centerY: meSim.y * CELL,
          scale: dirScale,
          rotation: d.angle,
          progress: clamp(d.age / d.life, 0, 1),
          alpha: d.strong ? 1 : 0.82,
        });
      }
    }

    // 准星命中标记（玩家炮弹命中敌方目标：击穿琥珀 / 未击穿冷灰 / 击毁玫红）
    for (const m of this.hitMarkers) {
      paintHitMarker(ctx, m.kind, {
        centerX: m.x * CELL,
        centerY: m.y * CELL,
        scale: HIT_FEEDBACK.markerScale,
        progress: clamp(m.age / m.life, 0, 1),
      });
    }

    // 浮动文字
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of this.floats) {
      const t = clamp(f.age / f.life, 0, 1);
      ctx.globalAlpha = 1 - t * t;
      ctx.fillStyle = f.color;
      ctx.font = f.big
        ? 'bold 17px "Segoe UI", "Microsoft YaHei", sans-serif'
        : 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(f.text, f.x * CELL, f.y * CELL - f.age * 26);
    }
    ctx.restore();

    // 阵亡重生倒计时（始终显示）
    this.drawRespawnHints(ctx);

    // 炮台机制动画：微自动吸附（磁吸准星 / 目标锁定环 / 涟漪）+ 副炮向主炮靠拢（扇面 / 引导线 / 开火摆动）
    this.drawTurretMechanismFx(ctx);

    if (this.debug) this.drawDebugOverlay(ctx);

    ctx.restore();

    // 屏幕空间提示
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 屏幕受击红晕（玩家坦克被命中 / 殉爆时四边玫红渐入，压在 HUD 之下）
    if (this.damageVignette > 0) {
      paintDamageVignette(ctx, {
        width: viewW,
        height: viewH,
        alpha: clamp(this.damageVignette / HIT_FEEDBACK.vignetteLife, 0, 1),
      });
    }
    this.drawBaseHud(ctx);
    // 顶部横幅：加入战斗（ENGAGE）/ 复活（REDEPLOY）
    this.drawSpawnBanner(ctx, viewW);
    const battle = this.sim.baseBattle;
    if (battle.isOver) {
      if (!this.finaleShown) {
        this.finaleShown = true;
        this.finaleAt = performance.now();
      }
      const elapsed = Math.max(0, (performance.now() - this.finaleAt) / 1000);
      // 先让基地殉爆演出约 0.6s，再淡入终局结算，避免盖住爆炸瞬间
      const introA = clamp((elapsed - 0.6) / 0.5, 0, 1);
      const t = Math.max(0, elapsed - 0.6);
      if (battle.winner === 'player') this.drawVictoryFinale(ctx, viewW, viewH, t, introA);
      else this.drawDefeatFinale(ctx, viewW, viewH, introA);
    } else if (this.paused) {
      ctx.fillStyle = 'rgba(7, 12, 23, 0.55)';
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.fillStyle = '#e8effa';
      ctx.font = 'bold 20px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('已暂停 · 按 P 继续', viewW / 2, viewH / 2);
      ctx.textAlign = 'left';
    } else if (!this.sim.player.alive) {
      // 剩余秒数只由基地停机坪的世界读秒展示，顶部条不重复报数，避免两处读数不一致
      ctx.fillStyle = 'rgba(7, 12, 23, 0.62)';
      ctx.fillRect(viewW / 2 - 150, 14, 300, 34);
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.7)';
      ctx.lineWidth = 1;
      ctx.strokeRect(viewW / 2 - 150, 14, 300, 34);
      ctx.fillStyle = '#fecdd3';
      ctx.font = 'bold 15px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('核心殉爆 · 基地停机坪读秒中', viewW / 2, 31);
      ctx.textAlign = 'left';
    }
  }

  /** 屏幕空间：胜利终局结算（终局美术：胜利光辉 + 绶带 + 徽记 + 星屑粒子） */
  private drawVictoryFinale(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, introA: number): void {
    const baseA = smooth01(introA);
    if (baseA <= 0) return;
    const art = getVictoryArt();
    const pal = FINALE_ART_PALETTE;
    const cx = w / 2;
    const k = Math.min(w / 1020, h / 640);
    const cy = h * 0.44;

    ctx.save();
    // 暗场 + 金色 / 天蓝径向光晕
    ctx.globalAlpha = baseA;
    ctx.fillStyle = 'rgba(4, 9, 18, 0.76)';
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(cx, cy, 12, cx, cy, Math.max(w, h) * 0.62);
    glow.addColorStop(0, 'rgba(245, 196, 81, 0.16)');
    glow.addColorStop(0.45, 'rgba(56, 189, 248, 0.08)');
    glow.addColorStop(1, 'rgba(7, 16, 30, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // 底层：胜利光辉（淡入 + 呼吸缩放 + 缓慢旋转）
    const raysIn = smooth01(t / 0.55);
    if (raysIn > 0) {
      const breathe = 1 + 0.015 * Math.sin(t * 1.7);
      const sc = 0.6 * k * breathe * (0.88 + 0.12 * raysIn);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.02 + t * 0.055);
      ctx.globalAlpha = baseA * raysIn * 0.95;
      ctx.drawImage(art.rays, -512 * sc, -512 * sc, 1024 * sc, 1024 * sc);
      ctx.restore();
    }

    // 中层：胜利绶带（上滑淡入）
    const bannerT = clamp((t - 0.48) / 0.52, 0, 1);
    if (bannerT > 0) {
      const be = easeOutCubic01(bannerT);
      const bs = 0.7 * k;
      const by = cy + 166 * k + (1 - be) * 36 * k;
      ctx.save();
      ctx.globalAlpha = baseA * smooth01(bannerT);
      ctx.drawImage(art.banner, cx - 512 * bs, by - 160 * bs, 1024 * bs, 320 * bs);
      ctx.restore();
    }

    // 顶层：胜利徽记（回弹缩放入场 + 轻微浮动）
    const emblemT = clamp((t - 0.12) / 0.52, 0, 1);
    if (emblemT > 0) {
      const eb = easeOutBack01(emblemT);
      const es = 0.68 * k * (0.42 + 0.58 * eb);
      const settled = smooth01((t - 0.72) / 0.6);
      const ey = cy - 76 * k + Math.sin(t * 1.8) * 4.5 * settled;
      ctx.save();
      ctx.globalAlpha = baseA * smooth01(emblemT * 1.7);
      ctx.drawImage(art.emblem, cx - 256 * es, ey - 256 * es, 512 * es, 512 * es);
      ctx.restore();

      // 徽记外圈旋转的四段金弧 + 菱形刻度
      const orbitA = smooth01((t - 0.72) / 0.5);
      if (orbitA > 0) {
        ctx.save();
        ctx.translate(cx, ey);
        ctx.rotate(t * 0.32);
        ctx.lineCap = 'round';
        for (let i = 0; i < 4; i += 1) {
          const a0 = (i * Math.PI) / 2 + 0.22;
          const a1 = a0 + 0.62;
          ctx.beginPath();
          ctx.arc(0, 0, 188 * k, a0, a1);
          ctx.globalAlpha = baseA * 0.55 * orbitA;
          ctx.strokeStyle = pal.goldLight;
          ctx.lineWidth = 2.4;
          ctx.stroke();
          const dx = Math.cos(a1) * 188 * k;
          const dy = Math.sin(a1) * 188 * k;
          ctx.beginPath();
          ctx.moveTo(dx, dy - 4.2);
          ctx.lineTo(dx + 4.2, dy);
          ctx.lineTo(dx, dy + 4.2);
          ctx.lineTo(dx - 4.2, dy);
          ctx.closePath();
          ctx.fillStyle = pal.goldHot;
          ctx.globalAlpha = baseA * 0.9 * orbitA;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 星屑粒子：围绕徽记向外飘散
    const pColors = [pal.goldLight, pal.gold, pal.cyanLight, pal.emeraldLight, pal.fireWhite];
    for (let i = 0; i < 42; i += 1) {
      const delay = 0.12 + (((i * 7) % 13) / 13) * 0.85;
      const pt = clamp((t - delay) / 1.15, 0, 1);
      if (pt <= 0) continue;
      const ang = (i * 2.399963) % (Math.PI * 2);
      const radius = (140 + ((i * 53) % 210)) * k * (0.25 + 0.75 * easeOutCubic01(pt));
      const px = cx + Math.cos(ang) * radius * 1.24;
      const py = cy - 10 * k + Math.sin(ang) * radius * 0.68 + pt * pt * 18 * k;
      const size = (2 + (i % 4)) * k * (1 - pt * 0.55);
      ctx.save();
      ctx.globalAlpha = baseA * (1 - pt) * 0.85;
      ctx.fillStyle = pColors[i % pColors.length];
      if (i % 6 === 0) {
        ctx.translate(px, py);
        ctx.rotate(t * 0.9 + i);
        ctx.fillRect(-size, -size * 0.32, size * 2, size * 0.64);
      } else if (i % 3 === 0) {
        ctx.translate(px, py);
        ctx.rotate(Math.PI / 4 + t * 0.6 + i);
        ctx.fillRect(-size * 0.72, -size * 0.72, size * 1.44, size * 1.44);
      } else {
        ctx.beginPath();
        ctx.arc(px, py, size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 底部操作提示
    const hintA = baseA * smooth01((t - 1.0) / 0.5);
    if (hintA > 0) {
      ctx.globalAlpha = hintA;
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 14px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('按 R 重置战场 · 顶栏可返回主菜单', cx, h - 26);
    }
    ctx.restore();
  }

  /** 屏幕空间：失败终局结算（玫红暗场 + 失败提示） */
  private drawDefeatFinale(ctx: CanvasRenderingContext2D, w: number, h: number, introA: number): void {
    const baseA = smooth01(introA);
    if (baseA <= 0) return;
    ctx.save();
    ctx.globalAlpha = baseA;
    ctx.fillStyle = 'rgba(4, 9, 18, 0.78)';
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(w / 2, h * 0.46, 10, w / 2, h * 0.46, Math.max(w, h) * 0.58);
    glow.addColorStop(0, 'rgba(251, 113, 133, 0.16)');
    glow.addColorStop(0.5, 'rgba(120, 40, 60, 0.08)');
    glow.addColorStop(1, 'rgba(7, 16, 30, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fda4af';
    ctx.font = 'bold 34px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText('失败 · 我方基地已被摧毁', w / 2, h / 2 - 16);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 16px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText('按 R 重置战场 · 顶栏可返回主菜单', w / 2, h / 2 + 28);
    ctx.restore();
  }

  /** 把当前战场状态投影成小地图帧数据：玩家 / 敌方、双方基地、当前镜头视野（不含炮弹） */
  private updateMinimap(dt: number): void {
    const sim = this.sim;
    const battle = sim.baseBattle;
    const p = sim.playerSim;
    const e = sim.enemySim;
    const baseMarker = (side: BaseSide) => {
      if (!battle.active) return null;
      const state = battle.bases[side];
      const placement = battle.placements[side];
      return {
        x: placement.center.x,
        y: placement.center.y,
        hpRatio: state.maxHp > 0 ? state.hp / state.maxHp : 0,
        alive: state.alive,
      };
    };
    this.minimap.update(dt, {
      player: {
        x: p.x,
        y: p.y,
        hullAngle: p.hullAngle,
        turretAngle: p.turrets[0]?.angle ?? p.hullAngle,
        alive: sim.player.alive,
      },
      enemy: { x: e.x, y: e.y, hullAngle: e.hullAngle, alive: sim.enemy.alive },
      playerBase: baseMarker('player'),
      enemyBase: baseMarker('enemy'),
      // 小地图视野框保持固定尺寸（1.0× 默认视野），不随主地图缩放变化
      camera: { x: this.cam.x, y: this.cam.y, width: this.viewW / CELL, height: this.viewH / CELL },
    });
  }

  /** 世界空间：绘制双方基地底座（平台 + 核心 / 残骸）、全部防御炮塔与基地血条 */
  private drawBases(ctx: CanvasRenderingContext2D): void {
    const battle = this.sim.baseBattle;
    if (!battle.active) return;
    const artScale = CELL / BASE_ART_PX_PER_CELL;
    const glowPulse = 0.5 + 0.5 * Math.sin(this.sim.simTime * 3.2);

    for (const side of BASE_SIDES) {
      const placement = battle.placements[side];
      const state = battle.bases[side];
      const other = side === 'player' ? battle.placements.enemy : battle.placements.player;
      const forward = Math.atan2(other.center.y - placement.center.y, other.center.x - placement.center.x);
      const level = baseDamageLevel(state.hp, state.maxHp, state.alive);

      paintBaseDeck(ctx, side, {
        centerX: placement.center.x * CELL,
        centerY: placement.center.y * CELL,
        scale: artScale,
        rotation: forward,
        damageLevel: level,
        glowPulse,
      });

      for (const mount of placement.turrets) {
        const ts = state.turrets[mount.index];
        if (!ts) continue;
        const turretAlive = state.alive && ts.alive;
        paintBaseTurret(ctx, side, {
          centerX: mount.position.x * CELL,
          centerY: mount.position.y * CELL,
          scale: artScale * mount.artScale,
          rotation: ts.angle,
          damageLevel: turretAlive ? level : 4,
          recoil: turretAlive ? (this.baseTurretRecoil[side]?.[mount.index] ?? 0) : 0,
        });
        if (turretAlive) {
          this.drawTurretHealthBar(ctx, side, mount.position.x * CELL, mount.position.y * CELL, ts.hp, ts.maxHp, mount.artScale);
        }
      }

      this.drawBaseHealthBar(ctx, side, placement.center.x * CELL, placement.center.y * CELL, state.hp, state.maxHp, state.alive);
    }
  }

  /** 世界空间：单座防御炮塔血条（贴在炮塔正上方，随美术缩放变窄） */
  private drawTurretHealthBar(
    ctx: CanvasRenderingContext2D,
    side: BaseSide,
    cx: number,
    cy: number,
    hp: number,
    maxHp: number,
    artScale: number,
  ): void {
    const ratio = maxHp > 0 ? clamp(hp / maxHp, 0, 1) : 0;
    const bw = artScale >= 0.9 ? 54 : 38;
    const bh = 4;
    const bx = cx - bw / 2;
    const by = cy - (artScale >= 0.9 ? 1.45 : 1.1) * CELL;
    const color = side === 'player' ? '#7dd3fc' : '#fda4af';
    ctx.save();
    ctx.fillStyle = 'rgba(7, 13, 25, 0.82)';
    ctx.fillRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
    ctx.fillStyle = color;
    ctx.fillRect(bx, by, bw * ratio, bh);
    ctx.restore();
  }

  /** 世界空间：基地血条（贴在基地正上方） */
  private drawBaseHealthBar(
    ctx: CanvasRenderingContext2D,
    side: BaseSide,
    cx: number,
    cy: number,
    hp: number,
    maxHp: number,
    alive: boolean,
  ): void {
    const ratio = alive && maxHp > 0 ? clamp(hp / maxHp, 0, 1) : 0;
    const bw = 104;
    const bh = 7;
    const bx = cx - bw / 2;
    const by = cy - 4.3 * CELL;
    const color = side === 'player' ? '#38bdf8' : '#fb7185';
    ctx.save();
    ctx.fillStyle = 'rgba(7, 13, 25, 0.86)';
    ctx.fillRect(bx - 2, by - 2, bw + 4, bh + 4);
    ctx.fillStyle = color;
    ctx.fillRect(bx, by, bw * ratio, bh);
    // 基地受击血条闪白（命中瞬间 1 → 0.5 s 衰减）
    const flash = this.baseFx.barFlash(side);
    if (flash > 0 && ratio > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.68).toFixed(3)})`;
      ctx.fillRect(bx, by, bw * ratio, bh);
    }
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 1.5, by - 1.5, bw + 3, bh + 3);
    ctx.fillStyle = alive ? '#e2e8f0' : '#94a3b8';
    ctx.font = 'bold 11px Consolas, "Cascadia Code", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const label = `${side === 'player' ? '我方基地' : '敌方基地'} ${alive ? Math.ceil(hp) : 0}/${maxHp}`;
    ctx.fillText(label, cx, by - 4);
    ctx.restore();
  }

  /** 屏幕空间：顶部双方基地耐久 HUD */
  private drawBaseHud(ctx: CanvasRenderingContext2D): void {
    const battle = this.sim.baseBattle;
    if (!battle.active) return;
    const { viewW } = this;
    const margin = 14;
    const barW = Math.min(250, Math.max(140, viewW * 0.27));
    const barH = 9;
    const top = 12;
    const sides: Array<{ side: BaseSide; align: 'left' | 'right' }> = [
      { side: 'player', align: 'left' },
      { side: 'enemy', align: 'right' },
    ];
    ctx.save();
    for (const { side, align } of sides) {
      const state = battle.bases[side];
      const color = side === 'player' ? '#38bdf8' : '#fb7185';
      const x = align === 'left' ? margin : viewW - margin - barW;
      const ratio = state.alive && state.maxHp > 0 ? clamp(state.hp / state.maxHp, 0, 1) : 0;
      ctx.fillStyle = 'rgba(7, 13, 25, 0.78)';
      ctx.fillRect(x - 6, top - 4, barW + 12, barH + 26);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 6.5, top - 4.5, barW + 13, barH + 27);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(x, top + 13, barW, barH);
      ctx.fillStyle = color;
      ctx.fillRect(x, top + 13, barW * ratio, barH);
      // 基地受击 HUD 血条闪白（与场上血条同源）
      const flash = this.baseFx.barFlash(side);
      if (flash > 0 && ratio > 0) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.68).toFixed(3)})`;
        ctx.fillRect(x, top + 13, barW * ratio, barH);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 11px Consolas, "Cascadia Code", monospace';
      ctx.textAlign = align === 'left' ? 'left' : 'right';
      ctx.textBaseline = 'top';
      const title = side === 'player' ? '我方基地' : '敌方基地';
      const aliveTurrets = state.alive ? state.turrets.filter((t) => t.alive).length : 0;
      const turretText = state.alive ? ` · 炮塔 ${aliveTurrets}/${state.turrets.length} 座` : ' · 已毁';
      ctx.fillText(`${title} ${state.alive ? Math.ceil(state.hp) : 0}/${state.maxHp}${turretText}`, align === 'left' ? x : x + barW, top - 1);
    }
    ctx.restore();
  }

  private drawTank(ctx: CanvasRenderingContext2D, key: TankKey): void {
    const tank: TankRuntime = key === 'player' ? this.sim.player : this.sim.enemy;
    if (!tank.alive) return;
    const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
    const pxPerMaster = CELL * tank.cellsPerMaster;
    const wheelRotation =
      tank.motionRadiusMaster > 0
        ? tank.motionPhase / tank.cellsPerMaster / tank.motionRadiusMaster
        : 0;

    paintChassis(ctx, tank.model.id, {
      centerX: sim.x * CELL,
      centerY: sim.y * CELL,
      scale: pxPerMaster,
      rotation: sim.hullAngle,
      coreSpec: tank.blueprint.coreSpec,
      armorLevel: tank.armorLevel,
      wheelRotation,
      mountType: tank.blueprint.mountType,
      includePlatform: false,
    });
    // 全部炮塔共用的转动平台独立图层：平台相对车体的转角 = 平台世界朝向 − 车体航向
    // （同一底盘所有炮塔共用一个平台转角，全部炮塔安装座随平台绕平台回转中心整体回转）
    const platformAngle = sim.turrets[0]?.angle ?? sim.hullAngle;
    const platformRotation = platformAngle - sim.hullAngle;
    paintTurretPlatform(ctx, tank.model.id, {
      centerX: sim.x * CELL,
      centerY: sim.y * CELL,
      scale: pxPerMaster,
      rotation: sim.hullAngle,
      platformRotation,
      mountType: tank.blueprint.mountType,
    });
    // 转盘探测器：固定在转盘正前方盘缘卡座，随平台回转；被打掉后从转盘脱落不再绘制
    const det = tank.detector;
    if (det && isDetectorOperational(det.state)) {
      const glow = 0.65 + 0.35 * Math.sin(this.sim.simTime * 4.2 + (key === 'player' ? 0 : 1.9));
      paintDetectorOnPlatform(ctx, tank.model.id, det.kind, {
        centerX: sim.x * CELL,
        centerY: sim.y * CELL,
        scale: pxPerMaster,
        rotation: sim.hullAngle,
        platformRotation,
        glow,
      });
    }

    for (const turret of tank.turrets) {
      const ts = sim.turrets.find((t) => t.slotIndex === turret.slotIndex);
      if (!ts) continue;
      const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
      const cx = pivot.x * CELL;
      const cy = pivot.y * CELL;
      if (turret.weapon && turret.fireState) {
        // 副炮台向主炮台瞄准方向缓缓靠拢（平滑偏角），开火瞬间再快速一摆并带回弹收回
        const aimOffset = this.secondaryAimOffset.get(`${key}:${turret.slotIndex}`) ?? 0;
        let swing = 0;
        const fx = this.convergeFx.find((f) => f.key === key && f.slotIndex === turret.slotIndex);
        if (fx) {
          const t = clamp(fx.age / fx.life, 0, 1);
          swing = fx.correction * 0.65 * Math.exp(-6 * t) * Math.cos(4.6 * t);
        }
        paintWeaponFire(ctx, turret.weapon.id, turret.fireState, {
          centerX: cx,
          centerY: cy,
          scale: pxPerMaster * turret.sizeScale,
          rotation: ts.angle + aimOffset + swing,
        });
      } else {
        // 空炮塔座：深色圆盘 + 指向线示意回转
        const iface = tank.model.interfaces.find((i) => i.slotIndex === turret.slotIndex);
        const radius = ((iface?.diameter ?? 22) / 2) * pxPerMaster * (iface ? 1 : turret.sizeScale);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ts.angle);
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(radius * 0.2, 0);
        ctx.lineTo(radius * 0.92, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /**
   * 世界空间：转盘探测器扫描形态与接触标记（强化可见度）。
   * - 探测中的坦克外圈先画一圈呼吸虚线提示环，一眼可见谁在探测；
   * - 红外：±halfAngle 高亮扇区（径向渐变）+ 外缘距离弧 + 亮扫掠光束（辉光 + 亮芯 + 末端光斑）；
   *   接触为四角锁定括号 + 脉冲锁定环（不区分敌我，统一琥珀色）；
   * - 雷达：最大探测圈 + 扩散脉冲圆波（外辉光 + 亮环 + 内部淡拖尾）；接触为量化圆点 + 误差圈（IFF：友方青色 / 敌方玫红）；
   * - 接触旁带深色底衬标注航迹号与距离（红外精确距离 / 雷达量化距离）。
   */
  private drawDetectorFx(ctx: CanvasRenderingContext2D): void {
    const keys: readonly TankKey[] = ['player', 'enemy'];
    const pulse = 0.5 + 0.5 * Math.sin(this.sim.simTime * 6.2);
    for (const key of keys) {
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      const det = tank.detector;
      if (!det || !tank.alive || !det.frame || !isDetectorOperational(det.state)) continue;
      const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
      const frame = det.frame;
      const cx = sim.x * CELL;
      const cy = sim.y * CELL;
      const accent = key === 'player' ? '56, 189, 248' : '251, 113, 133';

      // 探测中提示环：随探测脉动，放大后也能立刻辨认当前正在探测的车辆
      ctx.save();
      ctx.strokeStyle = `rgba(${accent}, ${(0.55 + 0.25 * pulse).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.arc(cx, cy, (1.55 + pulse * 0.12) * CELL, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (frame.kind === 'infrared' && frame.beam) {
        const beam = frame.beam;
        const half = (beam.halfAngleDeg * Math.PI) / 180;
        const rangePx = beam.range * CELL;
        ctx.save();
        // 扇区（径向渐变：靠近转盘更亮，远端渐隐）
        const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, rangePx);
        grad.addColorStop(0, `rgba(${accent}, 0.32)`);
        grad.addColorStop(0.55, `rgba(${accent}, 0.16)`);
        grad.addColorStop(1, `rgba(${accent}, 0.05)`);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, rangePx, beam.centerAngle - half, beam.centerAngle + half);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = `rgba(${accent}, 0.75)`;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // 外缘探测距离弧（高亮）
        ctx.beginPath();
        ctx.arc(cx, cy, rangePx, beam.centerAngle - half, beam.centerAngle + half);
        ctx.strokeStyle = `rgba(${accent}, 0.92)`;
        ctx.lineWidth = 3.4;
        ctx.stroke();
        // 当前扫掠光束：外辉光 + 亮芯 + 末端光斑
        const tipX = cx + Math.cos(beam.angle) * rangePx;
        const tipY = cy + Math.sin(beam.angle) * rangePx;
        ctx.strokeStyle = `rgba(${accent}, 0.35)`;
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tipX, tipY);
        ctx.stroke();
        ctx.fillStyle = `rgba(${accent}, 0.95)`;
        ctx.beginPath();
        ctx.arc(tipX, tipY, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (frame.kind === 'radar' && frame.wave) {
        const wave = frame.wave;
        const maxPx = wave.maxRange * CELL;
        const wavePx = wave.radius * CELL;
        const fade = 1 - clamp(wave.radius / Math.max(1, wave.maxRange), 0, 1);
        ctx.save();
        // 最大探测圈（虚线）
        ctx.strokeStyle = `rgba(${accent}, 0.52)`;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([7, 8]);
        ctx.beginPath();
        ctx.arc(cx, cy, maxPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        // 扩散圆波：内部淡拖尾 + 外辉光 + 亮环
        ctx.beginPath();
        ctx.arc(cx, cy, wavePx, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${accent}, ${(0.06 + 0.12 * fade).toFixed(3)})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${accent}, ${(0.3 + 0.55 * fade).toFixed(3)})`;
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(cx, cy, wavePx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.92)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, wavePx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 接触标记
      ctx.save();
      ctx.textBaseline = 'middle';
      for (const c of frame.contacts) {
        const px = c.x * CELL;
        const py = c.y * CELL;
        const color = c.iff === 'enemy' ? '#fb7185' : c.iff === 'friendly' ? '#38bdf8' : '#fbbf24';
        if (c.kind === 'radar') {
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.82;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(px, py, Math.max(8, c.errorRadius * CELL), 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, py, 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(7, 12, 23, 0.9)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else {
          const s = 11;
          ctx.strokeStyle = color;
          // 脉冲锁定环
          ctx.globalAlpha = 0.45 + 0.35 * pulse;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(px, py, s + 4 + pulse * 2, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2.3;
          ctx.beginPath();
          ctx.moveTo(px - s, py - s + 5);
          ctx.lineTo(px - s, py - s);
          ctx.lineTo(px - s + 5, py - s);
          ctx.moveTo(px + s - 5, py - s);
          ctx.lineTo(px + s, py - s);
          ctx.lineTo(px + s, py - s + 5);
          ctx.moveTo(px + s, py + s - 5);
          ctx.lineTo(px + s, py + s);
          ctx.lineTo(px + s - 5, py + s);
          ctx.moveTo(px - s + 5, py + s);
          ctx.lineTo(px - s, py + s);
          ctx.lineTo(px - s, py + s - 5);
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(px, py, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.font = 'bold 12px Consolas, "Cascadia Code", monospace';
        ctx.textAlign = 'left';
        const iffTag = c.iff === 'enemy' ? '·敌' : c.iff === 'friendly' ? '·友' : '';
        const label = `${c.trackId}${iffTag} ${c.distance.toFixed(1)}格`;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(7, 12, 23, 0.78)';
        ctx.fillRect(px + 13, py - 22, tw + 9, 17);
        ctx.fillStyle = color;
        ctx.fillText(label, px + 17.5, py - 13);
      }
      ctx.restore();
    }
  }

  /**
   * 世界空间：阵亡期间在己方基地停机坪的读秒（复活倒计时环中心的整秒大字 + 环下标签）。
   * 阵亡位置不再保留倒计时——镜头已移回基地，读秒只发生在基地停机坪（复活点）。
   */
  private drawRespawnHints(ctx: CanvasRenderingContext2D): void {
    const keys: readonly TankKey[] = ['player', 'enemy'];
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const key of keys) {
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      if (tank.alive || this.sim.baseBattle.isOver) continue;
      const spawn = this.sim.baseBattle.getSpawn(key);
      const cx = spawn.x * CELL;
      const cy = spawn.y * CELL;
      const remain = Math.max(0, tank.respawnAt - this.sim.simTime);
      const sinceDeath = Math.max(0, RESPAWN_DELAY - remain);
      const fadeIn = smooth01(clamp(sinceDeath / 0.22, 0, 1));
      const seconds = Math.max(1, Math.ceil(remain - 1e-4));
      // 整秒切换瞬间数字弹一下（remain 刚跨过整数时 frac 最大 → pop 最大，随后回落到 1）
      const frac = remain - Math.floor(remain);
      const pop = 1 + 0.16 * Math.pow(clamp(frac, 0, 1), 3);
      const color = key === 'player' ? '#7dd3fc' : '#fda4af';
      const glow = key === 'player' ? 'rgba(125, 211, 252, 0.7)' : 'rgba(253, 164, 175, 0.65)';

      ctx.save();
      ctx.globalAlpha = fadeIn;
      // 环心暗底：保证沙地 / 基地平台上的读秒数字清晰
      const halo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 76);
      halo.addColorStop(0, 'rgba(7, 12, 23, 0.74)');
      halo.addColorStop(0.6, 'rgba(7, 12, 23, 0.4)');
      halo.addColorStop(1, 'rgba(7, 12, 23, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, 76, 0, Math.PI * 2);
      ctx.fill();

      // 大号整秒读秒（4 → 1），带阵营色辉光与深色描边
      ctx.font = `bold ${Math.round(44 * pop)}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = color;
      ctx.strokeStyle = 'rgba(7, 12, 23, 0.92)';
      ctx.lineWidth = 5;
      ctx.shadowColor = glow;
      ctx.shadowBlur = 18;
      ctx.strokeText(`${seconds}`, cx, cy - 4);
      ctx.fillText(`${seconds}`, cx, cy - 4);
      ctx.shadowBlur = 0;

      ctx.fillStyle = 'rgba(226, 232, 240, 0.96)';
      ctx.font = 'bold 12px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText(key === 'player' ? '秒后重生 · 基地停机坪' : '秒后重生 · 敌方基地停机坪', cx, cy + 31);
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * 世界空间地面层（美术：src/spawnArt）：
   * ① 阵亡等待：在己方基地停机坪绘制复活倒计时环（progress = 剩余时间 ÷ 复活延迟，满环 1 → 空环 0）；
   * ② 加入战斗 / 复活序列期间的停机坪信标环（随序列淡入并在末帧淡出）。
   * 绘制在基地与坦克之下、地图底图之上。
   */
  private drawSpawnGroundFx(ctx: CanvasRenderingContext2D): void {
    const ringScale = respawnRingScaleForRadius(SPAWN_FEEDBACK.respawnRingRadiusCells, CELL);
    const keys: readonly TankKey[] = ['player', 'enemy'];
    for (const key of keys) {
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      if (tank.alive || this.sim.baseBattle.isOver) continue;
      const spawn = this.sim.baseBattle.getSpawn(key);
      const remain = Math.max(0, tank.respawnAt - this.sim.simTime);
      paintSpawnRing(ctx, key, {
        centerX: spawn.x * CELL,
        centerY: spawn.y * CELL,
        scale: ringScale,
        progress: spawnRespawnProgress(remain, RESPAWN_DELAY),
        rotation: this.sim.simTime * 0.12,
        phase: this.sim.simTime * 0.7,
        alpha: 0.95,
      });
    }
    for (const fx of this.spawnSequences) {
      const fadeIn = clamp(fx.age / 0.14, 0, 1);
      const fadeOut = clamp((fx.life - fx.age) / 0.42, 0, 1);
      const alpha = 0.92 * smooth01(fadeIn) * smooth01(fadeOut);
      if (alpha <= 0.004) continue;
      paintSpawnRing(ctx, fx.side, {
        centerX: fx.x * CELL,
        centerY: fx.y * CELL,
        scale: ringScale,
        rotation: fx.age * 0.2,
        phase: fx.age * 0.9,
        alpha,
      });
    }
  }

  /** 屏幕空间：顶部横幅（加入战斗 ENGAGE / 复活 REDEPLOY，滑入 → 停留 → 淡出，压在 HUD 之上、终局之下） */
  private drawSpawnBanner(ctx: CanvasRenderingContext2D, w: number): void {
    const banner = this.spawnBanner;
    if (!banner || this.sim.baseBattle.isOver) return;
    const isDeploy = banner.kind === 'deploy';
    const art = getSpawnBannerArt();
    const canvas = isDeploy ? art.deploy : art.respawn;
    const tIn = clamp(banner.age / SPAWN_FEEDBACK.bannerEnterTime, 0, 1);
    const tOut = clamp((banner.life - banner.age) / SPAWN_FEEDBACK.bannerExitTime, 0, 1);
    const alpha = Math.min(smooth01(tIn), smooth01(tOut));
    if (alpha <= 0.004) return;
    const targetW = Math.min(
      w * (isDeploy ? SPAWN_FEEDBACK.bannerWidthRatio : SPAWN_FEEDBACK.respawnBannerWidthRatio),
      isDeploy ? SPAWN_FEEDBACK.bannerMaxWidth : SPAWN_FEEDBACK.respawnBannerMaxWidth,
    );
    const scale = targetW / 1024;
    const bw = 1024 * scale;
    const bh = 320 * scale;
    const slide = (1 - easeOutCubic01(tIn)) * 26;
    const cy = SPAWN_FEEDBACK.bannerTopGap + bh / 2 - slide;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(canvas, w / 2 - bw / 2, cy - bh / 2, bw, bh);
    ctx.restore();
  }

  /* ───────────────────────── 炮台机制动画（微自动吸附 / 副炮靠拢） ───────────────────────── */

  /**
   * 始终绘制的炮台机制动画层（不受“调试覆盖层”开关影响，无文字）：
   * 1) 微自动吸附：原始准星 → 吸附准星之间的磁吸流动虚线 + 指向吸附点的箭头 + 收缩旋转的敌方锁定环 + 吸附锁定括号；
   * 2) 进入 / 离开吸附区瞬间在准星处扩散的涟漪。
   * （副炮向主炮靠拢只表现为副炮台炮管缓缓转向主炮瞄准方向，不画辅助线、不出文字。）
   */
  private drawTurretMechanismFx(ctx: CanvasRenderingContext2D): void {
    const time = this.sim.simTime;
    const player = this.sim.player;

    // 1) 吸附涟漪
    for (const rp of this.assistRipples) {
      const t = clamp(rp.age / rp.life, 0, 1);
      const cx = rp.x * CELL;
      const cy = rp.y * CELL;
      ctx.save();
      ctx.strokeStyle = rp.color;
      if (rp.strong) {
        ctx.globalAlpha = (1 - t) * 0.9;
        ctx.lineWidth = 2.2 * (1 - t) + 0.8;
        ctx.beginPath();
        ctx.arc(cx, cy, 6 + 26 * t, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = (1 - t) * 0.45;
        ctx.beginPath();
        ctx.arc(cx, cy, 5 + 13 * t, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.globalAlpha = (1 - t) * 0.5;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0.5, 17 - 9 * t), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2) 准星与微自动吸附磁吸动画（玩家存活且鼠标在场地内时始终绘制）
    if (!player.alive || !this.pointerInside) return;
    const rawX = this.mouseWorld.x * CELL;
    const rawY = this.mouseWorld.y * CELL;
    const leadSlot = player.turrets[0]?.slotIndex ?? 0;
    const assist = this.sim.playerAssistedAim(leadSlot, { x: this.mouseWorld.x, y: this.mouseWorld.y });
    const snapped = !!(assist && assist.active && assist.pull > 1e-4);

    if (!snapped) {
      // 普通青色准星
      ctx.save();
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rawX, rawY, 7, 0, Math.PI * 2);
      ctx.moveTo(rawX - 12, rawY);
      ctx.lineTo(rawX - 4, rawY);
      ctx.moveTo(rawX + 4, rawY);
      ctx.lineTo(rawX + 12, rawY);
      ctx.moveTo(rawX, rawY - 12);
      ctx.lineTo(rawX, rawY - 4);
      ctx.moveTo(rawX, rawY + 4);
      ctx.lineTo(rawX, rawY + 12);
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (!assist) return;

    const k = clamp(assist.pull / Math.max(1e-6, DEFAULT_TURRET_AIM_ASSIST.maxPull), 0, 1);
    const ax = assist.x * CELL;
    const ay = assist.y * CELL;

    // 3a) 原始鼠标位置：变暗的虚线准星（被吸附拉走前的位置）
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.arc(rawX, rawY, 5.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(rawX - 9, rawY);
    ctx.lineTo(rawX - 3.5, rawY);
    ctx.moveTo(rawX + 3.5, rawY);
    ctx.lineTo(rawX + 9, rawY);
    ctx.moveTo(rawX, rawY - 9);
    ctx.lineTo(rawX, rawY - 3.5);
    ctx.moveTo(rawX, rawY + 3.5);
    ctx.lineTo(rawX, rawY + 9);
    ctx.stroke();
    ctx.restore();

    // 3b) 磁吸连线：原始位置 → 吸附准星（流动虚线朝吸附点，并带拉近方向箭头）
    const dx = ax - rawX;
    const dy = ay - rawY;
    const dist = Math.hypot(dx, dy);
    if (dist > 2) {
      const ux = dx / dist;
      const uy = dy / dist;
      ctx.save();
      ctx.strokeStyle = '#fde047';
      ctx.globalAlpha = 0.4 + 0.5 * k;
      ctx.lineWidth = 1.1 + 1.1 * k;
      ctx.setLineDash([3, 4]);
      ctx.lineDashOffset = -((time * 70) % 7);
      ctx.beginPath();
      ctx.moveTo(rawX, rawY);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fde047';
      for (const frac of [0.46, 0.74]) {
        const cx2 = rawX + dx * frac;
        const cy2 = rawY + dy * frac;
        const size = 3.0 + 2.2 * k;
        ctx.beginPath();
        ctx.moveTo(cx2 + ux * size, cy2 + uy * size);
        ctx.lineTo(cx2 - uy * size * 0.82, cy2 + ux * size * 0.82);
        ctx.lineTo(cx2 + uy * size * 0.82, cy2 - ux * size * 0.82);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 3c) 敌方目标锁定环：虚线命中圈 + 收缩旋转的四段锁定弧 + 向内刻度
    const ex = this.sim.enemySim.x * CELL;
    const ey = this.sim.enemySim.y * CELL;
    const hitR = HIT_RADIUS * CELL;
    ctx.save();
    ctx.strokeStyle = '#fde047';
    ctx.globalAlpha = 0.22 + 0.32 * k;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(ex, ey, hitR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    const lockR = hitR * (1.72 - 0.36 * k);
    ctx.globalAlpha = 0.42 + 0.52 * k;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i += 1) {
      const a0 = time * 0.9 + (i * Math.PI) / 2 + 0.18;
      ctx.beginPath();
      ctx.arc(ex, ey, lockR, a0, a0 + 0.86);
      ctx.stroke();
    }
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 4; i += 1) {
      const a = -time * 0.6 + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(ex + Math.cos(a) * (lockR + 3), ey + Math.sin(a) * (lockR + 3));
      ctx.lineTo(ex + Math.cos(a) * (lockR + 9 - 2.5 * k), ey + Math.sin(a) * (lockR + 9 - 2.5 * k));
      ctx.stroke();
    }
    ctx.restore();

    // 3d) 吸附准星：琥珀色四角锁定括号（随强度收紧 + 缓慢旋转）+ 脉动环 + 中心点
    ctx.save();
    const pulse = 0.5 + 0.5 * Math.sin(time * 8);
    ctx.strokeStyle = '#fde047';
    ctx.globalAlpha = 0.5 + 0.3 * pulse;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(ax, ay, 9.5 + 1.6 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    const half = 15.5 - 4.5 * k;
    const arm = 5.2;
    ctx.translate(ax, ay);
    ctx.rotate(time * 0.7);
    ctx.globalAlpha = 0.95;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const) {
      ctx.beginPath();
      ctx.moveTo(sx * half - sx * arm, sy * half);
      ctx.lineTo(sx * half, sy * half);
      ctx.lineTo(sx * half, sy * half - sy * arm);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.fillStyle = '#fff7c2';
    ctx.beginPath();
    ctx.arc(ax, ay, 1.8 + 0.5 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawDebugOverlay(ctx: CanvasRenderingContext2D): void {
    // 基地防御炮塔射界圈（主炮塔 16 格虚线 / 副炮塔 11 格点线）
    const battle = this.sim.baseBattle;
    if (battle.active) {
      for (const side of BASE_SIDES) {
        if (!battle.bases[side].alive) continue;
        const color = side === 'player' ? 'rgba(56, 189, 248, 0.38)' : 'rgba(251, 113, 133, 0.38)';
        for (const mount of battle.placements[side].turrets) {
          const ts = battle.bases[side].turrets[mount.index];
          if (!ts || !ts.alive) continue;
          const spec = battle.turretSpecOf(mount.index);
          ctx.save();
          ctx.setLineDash(spec.engagementRange >= 18 ? [7, 6] : [3, 5]);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(mount.position.x * CELL, mount.position.y * CELL, spec.engagementRange * CELL, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    const keys: readonly TankKey[] = ['player', 'enemy'];
    for (const key of keys) {
      const tank = key === 'player' ? this.sim.player : this.sim.enemy;
      if (!tank.alive) continue;
      const sim = key === 'player' ? this.sim.playerSim : this.sim.enemySim;
      const sx = sim.x * CELL;
      const sy = sim.y * CELL;
      const color = key === 'player' ? '#38bdf8' : '#fb7185';

      // 车体碰撞圈
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = key === 'player' ? 'rgba(56, 189, 248, 0.8)' : 'rgba(251, 113, 133, 0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, HULL_RADIUS * CELL, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 炮塔枢轴标记
      for (const turret of tank.turrets) {
        const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
        const px = pivot.x * CELL;
        const py = pivot.y * CELL;
        ctx.save();
        ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(px - 5, py);
        ctx.lineTo(px + 5, py);
        ctx.moveTo(px, py - 5);
        ctx.lineTo(px, py + 5);
        ctx.stroke();
        ctx.restore();
      }

      // 血条
      const ratio = tank.life.maxHp > 0 ? clamp(tank.life.hp / tank.life.maxHp, 0, 1) : 0;
      const bw = 54;
      const bh = 5;
      const bx = sx - bw / 2;
      const by = sy - 1.95 * CELL;
      ctx.save();
      ctx.fillStyle = 'rgba(7, 13, 25, 0.85)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      ctx.fillStyle = color;
      ctx.fillRect(bx, by, bw * ratio, bh);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 11px Consolas, "Cascadia Code", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${Math.ceil(tank.life.hp)}/${tank.life.maxHp}`, sx, by - 3);
      ctx.restore();
    }

    // 玩家瞄准线：指向微自动吸附后的真实瞄准点（准星与吸附/靠拢动画由 drawTurretMechanismFx 始终绘制）
    if (this.pointerInside) {
      const player = this.sim.player;
      if (player.alive) {
        const primary = player.turrets.find((t) => t.weapon) ?? player.turrets[0];
        if (primary) {
          const pivot = turretPivotWorld(player, this.sim.playerSim, primary.slotIndex);
          const assist = this.sim.playerAssistedAim(primary.slotIndex, {
            x: this.mouseWorld.x,
            y: this.mouseWorld.y,
          });
          const tx = (assist?.x ?? this.mouseWorld.x) * CELL;
          const ty = (assist?.y ?? this.mouseWorld.y) * CELL;
          ctx.save();
          ctx.setLineDash([4, 5]);
          ctx.strokeStyle = assist?.active ? 'rgba(253, 224, 71, 0.6)' : 'rgba(125, 211, 252, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pivot.x * CELL, pivot.y * CELL);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 玩家炮口朝向 / 炮塔角度读数（贴在炮塔旁）
    const player = this.sim.player;
    if (player.alive) {
      ctx.save();
      ctx.font = '10px Consolas, "Cascadia Code", monospace';
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (const turret of player.turrets) {
        if (!turret.weapon) continue;
        const ts = this.sim.playerSim.turrets.find((t) => t.slotIndex === turret.slotIndex);
        if (!ts) continue;
        const pivot = turretPivotWorld(player, this.sim.playerSim, turret.slotIndex);
        const deg = ((((ts.angle * 180) / Math.PI) % 360) + 360) % 360;
        ctx.fillStyle = weaponAccentColor(turret.weaponId);
        ctx.fillText(`#${turret.slotIndex + 1} ${turret.weapon.name} ${deg.toFixed(0)}°`, pivot.x * CELL + 14, pivot.y * CELL - 16);
      }
      ctx.restore();
    }
  }

  /* ───────────────────────── 调试读数 ───────────────────────── */

  private updateReadout(): void {
    const sim = this.sim;
    const p = sim.player;
    const e = sim.enemy;
    const ps = sim.playerSim;
    const es = sim.enemySim;
    const lines: string[] = [];

    const audioText = !this.soundEnabled
      ? '音效关'
      : this.audioUnlocked
        ? '音效开'
        : '音效待解锁(点击/按键)';
    lines.push(`FPS ${Math.round(this.fps)} · ${this.paused ? '已暂停' : '运行中'} · ${audioText}`);
    lines.push(
      `地图 ${this.map.name} (${this.map.width}×${this.map.height}) · 底图${this.texturedMapEnabled ? '贴图' : '线框'}`,
    );

    const battle = sim.baseBattle;
    if (battle.active) {
      for (const side of BASE_SIDES) {
        const b = battle.bases[side];
        const label = side === 'player' ? '我方基地' : '敌方基地';
        const aliveTurrets = b.turrets.filter((t) => t.alive).length;
        const status = b.alive
          ? `炮塔 ${aliveTurrets}/${b.turrets.length} 座（主炮 18 格 / 副炮 11 格×2，可破坏）`
          : '已被摧毁';
        lines.push(`${label} HP ${b.alive ? Math.ceil(b.hp) : 0}/${b.maxHp} · ${status}`);
      }
      if (battle.inAssaultPhase && !battle.isOver) {
        lines.push('总攻阶段（基地过载）：防御炮塔停机 · 重型火炮攻城伤害提升 · 双方基地核心熔毁中');
      }
      if (battle.isOver) {
        const result = battle.winner === 'player' ? '玩家胜利' : battle.winner === 'enemy' ? '敌方胜利' : '平局（双方基地同毁）';
        lines.push(`对局结束：${result}（按 R 重置战场）`);
      }
    }

    const ps0 = p.assembled.summary;
    lines.push(`玩家 ${p.blueprint.name} [${p.model.name}]`);
    lines.push(
      `  HP ${Math.ceil(p.life.hp)}/${p.life.maxHp} · DEF ${ps0.frontDefense.toFixed(0)} · 总重 ${ps0.totalCombatWeight.toFixed(1)}t · 极速 ${ps0.maxSpeed.toFixed(2)} 格/s · 转向 ${ps0.maxTurnSpeedDeg.toFixed(0)}°/s`,
    );
    for (const turret of p.turrets) {
      if (!turret.weapon) {
        lines.push(`  炮位${turret.slotIndex + 1} 空炮塔座`);
        continue;
      }
      const w = turret.weapon;
      const status =
        turret.reloadLeft > 0
          ? `换弹中 ${turret.reloadLeft.toFixed(2)}s`
          : turret.cooldown > 0
            ? `间隔 ${turret.cooldown.toFixed(2)}s`
            : '就绪';
      lines.push(
        `  炮位${turret.slotIndex + 1} ${w.name} 弹药 ${turret.ammo}/${w.magazineSize} · ${status}`,
      );
    }
    const det = p.detector;
    if (!det) {
      lines.push('  探测器 未安装');
    } else if (!isDetectorOperational(det.state)) {
      lines.push(`  探测器 ${det.kind === 'infrared' ? '红外' : '雷达'} 已被击毁（已从转盘脱落）`);
    } else {
      const contacts = det.frame?.contacts ?? [];
      const desc = contacts
        .map(
          (c) =>
            `${c.trackId}${c.iff === 'enemy' ? '·敌' : c.iff === 'friendly' ? '·友' : ''} ${c.distance.toFixed(1)}格`,
        )
        .join(' / ');
      const phase = det.frame?.phase ?? det.state.phase;
      const activeLeft = det.frame?.activeLeft ?? det.state.activeLeft;
      const cooldownLeft = det.frame?.cooldownLeft ?? det.state.cooldownLeft;
      const keyName = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '未绑定';
      const trigger =
        phase === 'active'
          ? `探测中 ${Math.max(0, activeLeft).toFixed(1)}s`
          : phase === 'cooldown'
            ? `冷却 ${Math.max(0, cooldownLeft).toFixed(1)}s`
            : this.bindings.detector
              ? `就绪（按住 ${keyName} 探测）`
              : '就绪（探测器键未绑定，请到操控展示台设置）';
      lines.push(
        `  探测器 ${det.kind === 'infrared' ? '红外' : '雷达'} HP ${Math.ceil(det.state.hp)}/${det.state.maxHp} · ${trigger} · 接触 ${contacts.length}${desc ? `（${desc}）` : ''}`,
      );
    }
    const primaryTs = p.turrets[0]
      ? ps.turrets.find((t) => t.slotIndex === p.turrets[0].slotIndex)
      : undefined;
    lines.push(
      `  坐标 (${ps.x.toFixed(1)}, ${ps.y.toFixed(1)}) · 速度 ${ps.hullV.toFixed(2)} 格/s · 车体 ${(((ps.hullAngle * 180) / Math.PI) % 360).toFixed(0)}° · 炮塔 ${primaryTs ? ((((primaryTs.angle * 180) / Math.PI) % 360 + 360) % 360).toFixed(0) + '°' : '--'}`,
    );

    const es0 = e.assembled.summary;
    lines.push(`敌方 ${e.blueprint.name} [${e.model.name}]`);
    const dist = Math.hypot(es.x - ps.x, es.y - ps.y);
    const respawn = e.alive ? '' : ` · ${Math.max(0, e.respawnAt - sim.simTime).toFixed(1)}s 后重生`;
    lines.push(
      `  HP ${Math.ceil(e.life.hp)}/${e.life.maxHp} · DEF ${es0.frontDefense.toFixed(0)} · 距离 ${dist.toFixed(1)} 格${respawn}`,
    );

    lines.push(
      `玩家统计 开火 ${sim.stats.shots} · 命中 ${sim.stats.hits} · 伤害 ${Math.round(sim.stats.damageDealt)} · 击毁 ${sim.stats.kills} · 阵亡 ${sim.stats.deaths} · 撞墙 ${sim.stats.wallHits}`,
    );
    lines.push(
      `敌方统计 开火 ${sim.stats.enemyShots} · 命中 ${sim.stats.enemyHits} · 伤害 ${Math.round(sim.stats.enemyDamage)}`,
    );

    this.readoutEl.textContent = lines.join('\n');
  }
}
