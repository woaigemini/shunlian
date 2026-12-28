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
 * - 地图底图：src/mapArt/texturedMap 贴图化地图（河流 / 岩浆逐帧流动 + 岩浆喷发，可切换回 src/mapRenderer 线框底图）；
 * - 音效 / 音乐：底盘 / 武器 / 炮塔 / 基地防御 / 墙体受击与摧毁 / 坦克受击与核心殉爆六套 Web Audio 实时合成播放器 +
 *   src/maps/mapMusicPlayer 地图环境音乐 + public/assets/maps/battle-redesign 战斗音乐（正式版按地图自动选曲）。
 *
 * 本文件只负责渲染、输入、音频与战斗读数，不重复实现任何下层公式。
 */

import '../styles.css';
import './game.css';
import { ATTRIBUTION } from '../attribution';
import { BASE_SIDES, type BaseSide } from '../base';
import {
  BASE_ART_MASTER_SIZE,
  BASE_ART_PX_PER_CELL,
  baseDamageLevel,
  paintBaseDeck,
  paintBaseTurret,
  renderBaseCanvas,
} from '../baseArt';
import {
  BaseFxController,
  paintBaseFxGround,
  paintBaseFxOverlay,
  type BaseAmbientSource,
} from '../baseFxArt';
import { BaseDefenseAudioPlayer, type BaseWallMaterial } from '../baseAudio';
import {
  OUTCOME_DRAW_DELAY_SEC,
  OUTCOME_GAME_MIX,
  OUTCOME_VICTORY_DELAY_SEC,
  OutcomeAudioPlayer,
} from '../outcomeAudio';
import { WallAudioPlayer } from '../wallAudio';
import { TankCombatAudioPlayer } from '../tankCombatAudio';
import { StarAudioPlayer } from '../starAudio';
import { BATTLE_VARIANTS, getBattleMusicForBiome } from '../battleMusicLab/meta';
import {
  DETECTOR_VISION_PALETTE,
  detectorContactStyle,
  detectorPhaseGlow,
  detectorScopeStatusText,
  detectorVisionWallBounds,
  paintDetectorContact,
  paintDetectorDestroyBurst,
  paintDetectorOnPlatform,
  paintDetectorVisionBackdrop,
  paintDetectorVisionHud,
  paintDetectorVisionShell,
  paintDetectorVisionStar,
  paintDetectorVisionUnit,
  paintDetectorVisionWall,
  paintDetectorWheel,
  paintInfraredSweep,
  paintRadarSweep,
} from '../detectorArt';
import {
  EXPLOSION_ART_DURATION,
  EXPLOSION_ART_TOTAL_FRAMES,
  explosionArtScaleForRadius,
  explosionFrameAt,
  paintExplosion,
  paintExplosionScorch,
  renderExplosionCanvas,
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
import {
  startAnimatedTexturedMap,
  renderTexturedMap,
  type AnimatedTexturedMapHandle,
} from '../mapArt/texturedMap';
import { applyEdgeFeather, buildMapBackdrop } from '../mapArt/mapBackdrop';
import { WallFxController } from '../mapArt/wallFx';
import { paintWallFxGround, paintWallFxOverlay } from '../mapArt/wallFxPaint';
import { MapMusicPlayer } from '../maps/mapMusicPlayer';
import {
  isDetectorOperational,
  type DetectorKind,
  type DetectorPhase,
} from '../turret/detector';
import { DetectorAudioPlayer } from '../turret/detectorAudioPlayer';
import { ChargeAudioPlayer } from '../chargeAudio';
import { CHASSIS_MASTER_SIZE, CHASSIS_MODELS, CHASSIS_ORDER } from '../chassis/chassisModel';
import {
  paintChassis,
  paintTurretPlatform,
  renderChassisCanvas,
  renderTurretPlatformCanvas,
} from '../chassis/chassisTexture';
import { paintReverseShiftDust, resolveReverseShiftVisual } from '../chassis/reverseShiftArt';
import { ChassisAudioEngine } from '../chassis/chassisAudioPlayer';
import type { ChassisMotionState } from '../chassis/chassisAudio';
import { getChassisSlotCount } from '../chassis/mount';
import {
  formatKeyCode,
  resolveChassisIntent,
  type ChassisIntent,
  type KeyBindings,
} from '../controlDebug/bindings';
import { TouchControls } from './touchControls';
import { loadPlayerControls, savePlayerControls, type ControlSensitivity } from '../gameControls/playerControls';
import { buildMapByBiome, getMapMeta, isBiomePresetId, MAP_CATALOG } from '../maps';
import { renderMapBase } from '../mapRenderer';
import type { MapState, MapWall } from '../mapModel';
import { raycastBulletWallHit } from '../mapModel';
import { WALL_BRICK, WALL_ICE, WALL_STEEL, getBiomePalette, type BiomeId } from '../mapTerrain';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  normalizeUnitBlueprint,
  type UnitBlueprint,
} from '../unit';
import { CODE_DEBUG_MEMORY } from '../unit/savedDebugDefaults';
import { reorderLineupForStart } from '../garage/garageModel';
import { TurretAudioPlayer } from '../turret/turretAudioPlayer';
import { DEFAULT_TURRET_AIM_ASSIST } from '../turret/aimAssist';
import { chargeRateScale, chargeShotCountByRatio, getTurretChargeSpec } from '../turret/charge';
import { WEAPON_CATALOG, WEAPON_ORDER, weaponAccentColor } from '../weapons/catalog';
import { recommendedFlightScale } from '../weapons/projectileModel';
import { paintProjectileFlight } from '../weapons/projectileTexture';
import { WEAPON_MODELS } from '../weapons/weaponModel';
import {
  CHARGE_ART_MODEL,
  paintChargeMuzzleAura,
  paintChargeReleaseBurst,
  paintChargeShellAura,
  paintChargeWheel,
} from '../chargeArt';
import type { WeaponKind } from '../weapons/types';
import { WeaponAudioPlayer } from '../weapons/weaponAudioPlayer';
import { paintWeaponFire } from '../weapons/weaponFireTexture';
import { paintReloadSmoke, paintReloadWheel } from '../weapons/reloadArt';
import {
  FINALE_ART_PALETTE,
  renderDrawBannerCanvas,
  renderDrawEmblemCanvas,
  renderDrawRaysCanvas,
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
  type BattleSide,
  type BattleUnit,
  type SimEvent,
  type TeamBattleOptions,
  type TankKey,
  type TankRuntime,
} from './sim';
import { STAR_MAX_LEVEL, type StarPickup } from './starSystem';
import {
  paintStarAscensionFx,
  paintStarPickup as paintStarPickupArt,
  paintStarPickupBurst,
  paintStarTankGroundAura,
  paintStarTankOverlay,
  starTankHullMetrics,
  STAR_TANK_ART,
} from '../starArt';
import { MinimapRadar } from './minimap';
import {
  BATTLE_NOTICE_ART,
  BattleNoticeAudio,
  paintBattleNotice,
  type BattleNoticeFx,
} from '../battleNotice';
import type { OnlineBattle } from '../net/onlineBattle';
import type { OnlineInputSnapshot, OnlineStatus } from '../net/onlineTypes';
import { normalizeNickname } from '../player/nickname';
import { paintNicknamePlate } from '../player/nicknameArt';

/** 渲染尺度：每格像素（CSS px） */
const CELL = 32;

/**
 * 换弹反馈（纯程序化绘制，无美术资源）：
 * - 鼠标位置换弹转圈：进度弧顺时针增长，外圈刻度按装填阶段棘轮式跳动；
 * - 换弹开始 / 完成各一次很小的镜头顿挫，让“空仓 → 装填 → 上膛”有落点。
 */
const RELOAD_FEEDBACK = {
  /** 转圈环半径 / 线宽（屏幕 CSS px，不随镜头缩放变化） */
  wheelRadius: 16,
  wheelLineWidth: 3,
  /** 换弹开始 / 完成时的镜头顿挫幅度（px）与时长（s） */
  startShake: 1.6,
  startShakeLife: 0.14,
  endShake: 1.0,
  endShakeLife: 0.12,
  /** 换弹开始 / 完成圆环动画时长（s） */
  startPopLife: 0.18,
  donePopLife: 0.22,
} as const;

/**
 * 地图视角缩放：
 * - 默认视野 1.0×，最大放大 2.4×（局部跟随）；
 * - 最小倍率固定为 0.41×（可见更大范围战场，不随地图尺寸变化）；
 * - 滚轮每档 1.03×；坦克静止、停火且无操作 2.8 秒后，放大状态自动回到 1.0× 默认视野
 *   （主动缩小到 1.0× 以下看更远视野时不会被自动拉回）。
 */
const CAMERA_MIN_ZOOM = 0.41;
const CAMERA_DEFAULT_ZOOM = 1;
const CAMERA_MAX_ZOOM = 2.4;
const CAMERA_WHEEL_STEP = 1.03;
const CAMERA_WHEEL_THRESHOLD = 100;
const CAMERA_AUTO_RETURN_DELAY = 2.8;
const CAMERA_WHEEL_HOLD = 1.2;
/** 地图缩放动画：基础时长 + 每档追加时长（秒）与封顶 */
const ZOOM_ANIM_BASE_TIME = 0.55;
const ZOOM_ANIM_PER_STEP_TIME = 0.55;
const ZOOM_ANIM_MAX_TIME = 1.8;
/** 车头朝上视角的旋转步长（rad）与步间停顿（秒）：逐档跟随，形成轻微机械顿挫 */
const VIEW_ANGLE_STEP = Math.PI / 36;
const VIEW_ANGLE_HOLD = 0.045;
/** 触屏端：镜头跟随改为限速平滑，默认约 45°/秒，灵敏度可在设置中调整 */
const TOUCH_VIEW_ANGLE_SPEED = (45 * Math.PI) / 180;
/** 触屏炮塔按钮的瞄准目标角速度（实际仍受炮塔方向机最大转速限制） */
const TOUCH_TURRET_TURN_SPEED = (110 * Math.PI) / 180;

/** 平滑缩放缓动：正弦缓入缓出，起步与收尾都柔和，整体更丝滑 */
function smoothZoomEase(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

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
/**
 * 战斗底图边缘羽化宽度（世界格）：
 * 地图边缘不再画明显边界线，而是向内渐隐、淡入战场外围的模糊远景（物理阻挡仍由空气墙承担）。
 */
const MAP_EDGE_FEATHER_CELLS = 6.5;
/** 边缘起保持完全透明的宽度（世界格）：覆盖不可驶入的边界墙区域，避免雾化波及基地平台 */
const MAP_EDGE_FEATHER_HOLD_CELLS = 2.4;

interface Spark {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  size: number;
}

/** 换弹枪烟（美术：src/weapons/reloadArt · 纯程序化绘制，无音频） */
interface ReloadSmokeFx {
  x: number;
  y: number;
  age: number;
  life: number;
  seed: number;
}

/** 蓄力齐射释放爆闪（美术：src/chargeArt · 纯程序化绘制，无音频） */
interface ChargeBurstFx {
  x: number;
  y: number;
  angle: number;
  scale: number;
  shots: number;
  visual: 'pellet' | 'salvo' | 'ap';
  accent: string;
  seed: number;
  age: number;
  life: number;
}

/** 探测器被击毁爆闪（美术：src/detectorArt/detectorFxArt* · 纯程序化绘制，无音频） */
interface DetectorDestroyFx {
  x: number;
  y: number;
  kind: DetectorKind;
  seed: number;
  age: number;
  life: number;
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

/** 星被拾取瞬间的金色扩散爆闪（世界空间，伪 3D 星体拾取反馈） */
interface StarPickupBurstFx {
  x: number;
  y: number;
  age: number;
  life: number;
  seed: number;
}

/** 拾取星后的升星 / 超载演出（世界空间，跟随拾取位置） */
interface StarAscensionFx {
  key: TankKey;
  x: number;
  y: number;
  level: number;
  overdrive: boolean;
  age: number;
  life: number;
  seed: number;
  hullHalfLength: number;
  hullHalfWidth: number;
}

/** 坦克核心殉爆序列帧特效（美术：src/explosionArt · 8 帧 / 0.95 s） */
interface TankExplosionFx {
  x: number;
  y: number;
  /** 爆炸半径（格），与 coreExplosion 的 blastRadius 同口径 */
  radius: number;
  age: number;
  life: number;
  side: BattleSide;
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
  side: BattleSide;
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

/** 平局终局美术贴图（懒渲染缓存：琥珀光辉 1024² / 平局徽记 512² / DRAW 绶带 1024×320） */
let drawArtCache: { rays: HTMLCanvasElement; emblem: HTMLCanvasElement; banner: HTMLCanvasElement } | null = null;

function getDrawArt(): { rays: HTMLCanvasElement; emblem: HTMLCanvasElement; banner: HTMLCanvasElement } {
  if (!drawArtCache) {
    drawArtCache = {
      rays: renderDrawRaysCanvas(),
      emblem: renderDrawEmblemCanvas(),
      banner: renderDrawBannerCanvas(),
    };
  }
  return drawArtCache;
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
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName !== 'INPUT') return false;
  // 滑块 / 复选框 / 按钮不是文字输入：聚焦它们时仍应允许 WASD 驾驶
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(
    (target as HTMLInputElement).type,
  );
}

const LEGACY_KEYCODES: Readonly<Record<number, string>> = {
  13: 'Enter',
  16: 'ShiftLeft',
  17: 'ControlLeft',
  18: 'AltLeft',
  27: 'Escape',
  32: 'Space',
  37: 'ArrowLeft',
  38: 'ArrowUp',
  39: 'ArrowRight',
  40: 'ArrowDown',
};

/**
 * 统一解析键盘物理码。
 *
 * 联想 / 旧版 Chromium 在中文输入法或部分键盘布局下可能只给 keyCode，
 * 或把 KeyboardEvent.code 报成空值 / Unidentified；这里按 code → key → keyCode
 * 逐级兜底，保证 WASD 在 Edge、联想浏览器等环境下都能被识别。
 */
function resolveKeyboardCode(ev: KeyboardEvent): string {
  let code = ev.code;
  if (!code || code === 'Unidentified') {
    const key = ev.key;
    if (key && key.length === 1) {
      const upper = key.toUpperCase();
      if (upper >= 'A' && upper <= 'Z') code = `Key${upper}`;
      else if (upper >= '0' && upper <= '9') code = `Digit${upper}`;
    }
    if (!code && typeof ev.keyCode === 'number') {
      const keyCode = ev.keyCode;
      if (keyCode >= 65 && keyCode <= 90) code = `Key${String.fromCharCode(keyCode)}`;
      else if (keyCode >= 48 && keyCode <= 57) code = `Digit${String.fromCharCode(keyCode)}`;
      else if (LEGACY_KEYCODES[keyCode]) code = LEGACY_KEYCODES[keyCode];
    }
  }
  return code;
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
  /** 本机玩家昵称：联机握手时同步给对手；缺省使用 GameAppOptions.playerName */
  localNick?: string;
  /** 收到对手昵称时回调（供页面展示 / 状态提示） */
  onOpponentName?: (nick: string) => void;
  onStatus?: (status: OnlineStatus, detail?: string) => void;
}

/** 一局结束（基地被毁 / 超时平局）时的真实结果，供页面写入玩家生涯档案 */
export interface BattleFinishedInfo {
  /** player = 玩家方胜利；enemy = 敌方胜利；null = 平局 */
  winner: 'player' | 'enemy' | null;
  /** 本局玩家方击毁的敌方单位数（取战斗统计 kills） */
  kills: number;
  /** 是否联机对战 */
  online: boolean;
}

export interface GameAppOptions {
  online?: GameAppOnlineOptions;
  /** 玩家昵称（主界面 / 人机 / 联机入口带入；显示在基地与星阶 HUD） */
  playerName?: string;
  /** 对手显示名（人机为 AI 队伍名，联机为对手昵称的初始值，握手后自动更新） */
  opponentName?: string;
  /** 联机模式使用标准化配装，确保双方模拟一致 */
  blueprint?: UnitBlueprint;
  /** 玩家车库队列（6 台，按顺序补车）；提供时以第 1 台为首发 */
  playerGarage?: UnitBlueprint[];
  /** 车库选择栏预览模式：先渲染战场但不播放入场部署 FX，选择确认后再部署 */
  previewMode?: boolean;
  /** 玩家阵亡后请求从剩余车库坦克中选择下一台 */
  onGarageRespawnSelect?: (
    request: { available: UnitBlueprint[]; total: number },
    choose: (index: number) => void,
  ) => void;
  enemyBlueprint?: UnitBlueprint;
  map?: BiomeId;
  /** 人机团队配置（1v1 / 2v2 / 3v3 + AI 难度与作战程序）；联机模式忽略 */
  team?: TeamBattleOptions;
  /** 换图 / 重置等重操作开始与结束：页面据此显示轻量加载遮罩 */
  onBusy?: (busy: boolean, label?: string) => void;
  /** 完成一局（基地被毁 / 超时平局）后回调一次：用于写入玩家生涯战绩 */
  onBattleFinished?: (result: BattleFinishedInfo) => void;
}

/** 分阶段初始化回调：进度 0–1，供加载界面显示真实阶段 */
export interface GameInitHooks {
  onStage?: (progress: number, label: string, detail?: string) => void;
}

/** 五角星路径（世界 / HUD 共用）：不含美术资源，仅作星道具与星阶读数的占位符号 */
function traceStarPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number): void {
  const inner = outer * 0.45;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export class GameApp {
  /** 按单位键取运行时（不存在时抛错） */
  private unitOf(key: TankKey): BattleUnit {
    return this.sim.unitByKey(key);
  }

  /** 单位所属阵营（渲染 / 音效配色用） */
  private sideOf(key: TankKey): BattleSide {
    return this.sim.findUnit(key)?.side ?? 'enemy';
  }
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
  private playerGarage: UnitBlueprint[] | undefined;
  private enemyBlueprint: UnitBlueprint;
  private teamOptions: TeamBattleOptions | undefined;
  /** HUD 双方显示名：玩家昵称 / 对手名（联机握手后由 OnlineBattle 更新） */
  private playerName: string;
  private opponentName: string;
  private readonly previewMode: boolean;
  private readonly onGarageRespawnSelect:
    | ((request: { available: UnitBlueprint[]; total: number }, choose: (index: number) => void) => void)
    | null;
  private biome: BiomeId = 'desert';
  private map!: MapState;
  private mapBase!: HTMLCanvasElement;
  /** 地图外围的模糊远景贴图（3×3 镜像拼贴，中心与地图坐标对齐；切图时重建） */
  private mapBackdrop: HTMLCanvasElement | null = null;
  /** 贴图化底图的河流 / 岩浆流动动画句柄（重绘底图时先停旧动画，避免 RAF 泄漏） */
  private mapAnimation: AnimatedTexturedMapHandle | null = null;
  /** 离屏底图每格像素数（大地图自动降密，≤ CELL） */
  private mapBasePxPerCell = CELL;
  /** 是否使用贴图化地图底图（src/mapArt/texturedMap）；关闭则回退到线框底图 renderMapBase */
  private texturedMapEnabled = true;
  private sim!: GameSim;

  private readonly controlSettings = loadPlayerControls();
  private readonly bindings: KeyBindings = this.controlSettings.bindings;
  /** 主界面设置里的自动瞄准（战斗内可在 Esc 设置中临时切换） */
  private autoAimEnabled = this.controlSettings.autoAim;
  private readonly pressed = new Set<string>();
  /** 触屏虚拟摇杆输入；null 表示没有触屏操作 */
  private touchIntent: ChassisIntent | null = null;
  private touchControls: TouchControls | null = null;
  /** 触屏开火 / 蓄力 / 探测器按住状态：与鼠标状态分离，多指同时操作不会互相打断 */
  private touchFireHeld = false;
  private touchChargeHeld = false;
  private touchDetectorHeld = false;
  /** 触屏「视野」按键的一次性切换请求（下一帧消费） */
  private touchVisionRequested = false;
  /** 触屏炮塔转向（-1 左 / +1 右 / 0 松开）与相对瞄准角 */
  private touchTurretTurn: -1 | 0 | 1 = 0;
  private touchTurretAimAngle: number | null = null;
  private touchTurretAimActive = false;
  /** 正在触摸画布瞄准开火的 pointerId（手指抬起仅清除这一个触点，不影响开火键） */
  private aimPointerId: number | null = null;
  private mouseDown = false;
  /** 蓄力键：长按右键 / C 蓄力，松开释放齐射（普通左键 / 空格射击不受影响） */
  private chargeHeld = false;
  /** 探测视野是否打开（默认 V 切换；只在玩家装有探测器且存活时有效） */
  private detectorVisionOpen = false;
  /** 上一帧探测视野键是否按住（用于检测按下沿） */
  private detectorVisionKeyHeld = false;
  private pointerInside = false;
  private mouseCss = { x: 0, y: 0 };
  private mouseWorld = { x: 0, y: 0 };
  /** 按住 Alt 时恢复显示系统鼠标指针 */
  private altCursorVisible = false;

  private lastIntent: ChassisIntent = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 };

  private cam = { x: 0, y: 0 };
  /** 世界层旋转角（rad）：让玩家车头始终指向屏幕上方（固定前方） */
  private viewAngle = 0;
  /** 逐档追赶视角时每个档位的停顿计时（秒） */
  private viewAngleHold = 0;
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
  /** 平滑缩放动画：起点 / 终点 / 已进行时间 / 时长 */
  private zoomAnimFrom = 1;
  private zoomAnimTo = 1;
  private zoomAnimElapsed = 0;
  private zoomAnimDuration = 0;
  private zoomAnimating = false;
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
  /** 本局真实结果是否已上报（每局一次；换图 / 重置后重置，允许下一局再次上报） */
  private battleResultReported = false;
  private readonly onBattleFinished: ((result: BattleFinishedInfo) => void) | null;

  private sparks: Spark[] = [];
  private floats: FloatText[] = [];
  /** 星拾取爆闪序列（美术：src/starArt · paintStarPickupBurst） */
  private starBursts: StarPickupBurstFx[] = [];
  /** 升星 / 超载演出序列（美术：src/starArt · paintStarAscensionFx） */
  private starAscensions: StarAscensionFx[] = [];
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
  /** 上一帧反向换挡阶段（null = 不在换挡中），用于每次换挡只触发一次音效 */
  private lastReverseShiftPhase: 'brake' | 'pause' | null = null;
  /** 镜头震动（已进行时间 / 总时长 / 幅度 px） */
  private camShake = { age: 0, life: 0, amp: 0 };
  /** 换弹开始顿挫（鼠标处换弹转圈环的入场动画；slotIndex 为触发炮位） */
  private reloadStartFx = { slotIndex: -1, age: 0, life: 0 };
  /** 换弹完成顿挫（鼠标处扩散环计时） */
  private reloadDoneFx = { age: 0, life: 0 };
  /** 换弹时炮塔位置的小股枪烟（纯程序化美术，无音频） */
  private reloadSmokes: ReloadSmokeFx[] = [];
  /** 蓄力齐射释放爆闪序列（美术：src/chargeArt · 无音频） */
  private chargeBursts: ChargeBurstFx[] = [];
  /** 探测器被击毁爆闪序列（美术：src/detectorArt/detectorFxArt* · 无音频） */
  private detectorBursts: DetectorDestroyFx[] = [];
  /** 换弹进度节拍：记录每个炮位已经播放过的 1/4 阶段（避免重复咔哒） */
  private reloadCueStages = new Map<number, number>();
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
  /** 右上角复活提醒卡（非本人复活 / 补车只提示，不播放复活序列） */
  private battleNotices: BattleNoticeFx[] = [];
  private battleNoticeAudio: BattleNoticeAudio | null = null;
  /** 蓄力音效状态：当前播放的玩家蓄力武器 / 满蓄提示是否已响 / 共享冷却是否刚结束 */
  private chargeAudioWeapon: WeaponKind | null = null;
  private chargeAudioReady = false;
  private chargeAudioCooling = false;

  private audio: {
    chassis: ChassisAudioEngine;
    weapon: WeaponAudioPlayer;
    turret: TurretAudioPlayer;
    charge: ChargeAudioPlayer;
    base: BaseDefenseAudioPlayer;
    outcome: OutcomeAudioPlayer;
    wall: WallAudioPlayer;
    tankCombat: TankCombatAudioPlayer;
    star: StarAudioPlayer;
    detector: DetectorAudioPlayer;
    mapMusic: MapMusicPlayer;
  } | null = null;
  private audioUnlocked = false;
  private soundEnabled = true;
  /** 对局设置浮层 / 是否打开 / 打开前的暂停状态 */
  private settingsOverlay: HTMLDivElement | null = null;
  private settingsOpen = false;
  private settingsPausedBefore = false;
  /** 玩家是否已退出操控并由 AI 托管 */
  private playerAiTakeover = false;
  private aiTakeoverBadge: HTMLDivElement | null = null;
  /** 观战模式：玩家所有车库坦克耗尽后，继续跟随存活单位观战 */
  private spectatorActive = false;
  private spectatorTargetKey: TankKey | null = null;
  private spectatorBar: HTMLDivElement | null = null;
  /** 探测器音效状态跟踪：phase 变化 / 接触数 / 扫描节拍 / 蓄力锁定沿 */
  private readonly detectorAudioState: Record<
    string,
    { phase: DetectorPhase; contactCount: number; lastScanAt: number; locked: boolean }
  > = {
    player: { phase: 'ready', contactCount: 0, lastScanAt: -10, locked: false },
    enemy: { phase: 'ready', contactCount: 0, lastScanAt: -10, locked: false },
  };
  /** 星刷新提示音节流：同一对星只播一次，避免两个 starSpawn 事件叠音 */
  private lastStarSpawnCueAt = -10;
  /** 战斗音乐（battle-redesign 烘焙音频，按曲目 id 切换循环播放） */
  private battleMusic: HTMLAudioElement | null = null;
  private battleTrackId = '';
  /** 已写入 Audio 元素 src 的曲目 id（延迟加载：未与页面交互前不预下载数 MB 音频） */
  private battleTrackSrcId = '';
  /** 是否已经交火：首次开火后才允许播放战斗音乐，避免开场/车库阶段与其它音频叠加 */
  private battleEngaged = false;

  private rafId = 0;
  /** 战斗循环异常只记录一次，避免控制台被刷屏 */
  private tickErrorLogged = false;
  private lastTime = 0;
  private fps = 60;
  private uiAccum = 0;
  /** 画布尺寸观察器：尺寸变化时才重设 backing store，避免每帧读取布局 */
  private resizeObserver: ResizeObserver | null = null;
  /** 动态渲染倍率：帧率不足时降低内部分辨率，优先保证流畅 */
  private renderQuality = 1;
  private qualityCooldown = 0;
  private readonly onWindowResize = (): void => this.resizeCanvas();
  /** 战斗动画预渲染缓存：启动阶段一次性烘焙，运行期只做 drawImage */
  private readonly chassisSpriteCache = new Map<string, HTMLCanvasElement>();
  private readonly platformSpriteCache = new Map<string, HTMLCanvasElement>();
  private readonly baseDeckSpriteCache = new Map<string, HTMLCanvasElement>();
  private readonly baseTurretSpriteCache = new Map<string, HTMLCanvasElement>();
  private readonly explosionSpriteCache = new Map<string, HTMLCanvasElement>();
  /** P2P 联机锁步控制器（单机模式为 null） */
  private online: OnlineBattle | null = null;
  /** 是否为联机模式：GameSim 以此开启确定性零散布 */
  private onlineMode = false;
  /** 联机配置（构造时保存，init 阶段按需异步载入联机模块） */
  private readonly onlineOptions: GameAppOnlineOptions | null;
  /** 页面注入的战场重建忙碌提示 */
  private readonly onBusy: ((busy: boolean, label?: string) => void) | null;
  /** 初始配装校验提示，延后到 init 阶段展示 */
  private initialBuildNotice = '';
  /** 初始化 Promise：防止重复进入 */
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  /** 第一帧渲染完成标记与等待队列（加载界面据此确认战场真正可见） */
  private firstFrameReady = false;
  private firstFrameWaiters: Array<() => void> = [];
  /** 换图互斥：避免连续切换导致重复重建 */
  private mapReloading = false;

  constructor(options: GameAppOptions = {}) {
    this.onlineMode = Boolean(options.online);
    this.onlineOptions = options.online ?? null;
    this.onBusy = options.onBusy ?? null;
    this.onBattleFinished = options.onBattleFinished ?? null;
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
    // 操作提示里的探测器键跟随操控方案（默认 F / V，改键后同步显示）
    const hintEl = document.querySelector<HTMLElement>('.game-hint');
    if (hintEl) {
      const detLabel = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '—';
      const visionLabel = this.bindings.detectorVision ? formatKeyCode(this.bindings.detectorVision) : '—';
      const baseHint = `WASD / 方向键 驾驶 · 鼠标瞄准 · 左键 / 空格 开火 · 长按右键 / C 蓄力齐射 · ${detLabel} 探测 · ${visionLabel} 探测视野`;
      hintEl.textContent = `${baseHint} · 四角抢星升阶 · 车头恒朝屏幕上方 · 按住 Alt 显示鼠标 · R 重置 · P 暂停`;
    }
    this.debug = this.debugCheck.checked;
    this.texturedMapEnabled = this.texMapCheck.checked;

    this.playerGarage = options.playerGarage;
    this.previewMode = options.previewMode === true;
    this.onGarageRespawnSelect = options.onGarageRespawnSelect ?? null;
    this.playerName = normalizeNickname(options.playerName ?? '') || '玩家';
    this.opponentName = normalizeNickname(options.opponentName ?? '') || '对手';
    const initialBlueprint = options.playerGarage?.[0] ?? options.blueprint;
    const initialBuild = initialBlueprint
      ? { blueprint: initialBlueprint, notice: '' }
      : createInitialBlueprint();
    this.blueprint = initialBuild.blueprint;
    this.enemyBlueprint =
      options.enemyBlueprint ?? createDefaultUnitBlueprint('light-tank', '敌方轻坦（轻炮）');
    this.teamOptions = options.team;
    this.initialBuildNotice = initialBuild.notice;
    if (options.map && isBiomePresetId(options.map)) this.biome = options.map;
  }

  /**
   * 分阶段初始化（加载流程核心）。
   * - 构造只做轻量字段准备；地图生成、模拟构建、底图绘制等重活全部放到这里；
   * - 每个重活之前先回调阶段文案，再让出一帧让加载界面完成绘制；
   * - 首帧渲染完成后才返回，保证加载界面淡出时战场已经可见。
   */
  async init(hooks: GameInitHooks = {}): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) this.initPromise = this.runInit(hooks);
    return this.initPromise;
  }

  private async runInit(hooks: GameInitHooks): Promise<void> {
    const report = (progress: number, label: string, detail?: string): void => {
      hooks.onStage?.(progress, label, detail);
    };
    const yieldFrame = (): Promise<void> => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    report(0.04, '正在校准战术终端…', '初始化画布与界面外壳');
    await yieldFrame();

    this.populateSelects();
    this.populateBattleMusicSelect();
    this.resizeCanvas();
    this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
    this.resizeObserver.observe(this.canvas);
    window.addEventListener('resize', this.onWindowResize);

    report(0.16, '正在生成战场地形…', `战场：${getMapMeta(this.biome).name}`);
    await yieldFrame();
    this.prepareMap(this.biome);

    report(0.56, '正在预渲染战斗动画…', '缓存坦克 / 基地 / 爆炸序列帧');
    await yieldFrame();
    this.prewarmBattleSprites();

    report(0.76, '正在绘制战场纹理…', '生成地形底图与小地图');
    await yieldFrame();
    this.applyMapVisuals();

    report(0.84, '正在初始化战斗界面…', '绑定操控、HUD 与音频');
    await yieldFrame();
    this.bindEvents();
    this.showBuildNotice(this.initialBuildNotice);
    this.applyOnlineModeUi();

    report(0.9, '正在展开战术视野…', '等待第一帧画面');
    const firstFrame = this.waitForFirstFrame();
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    await firstFrame;

    if (this.onlineOptions) {
      report(0.95, '正在载入联机模块…', '建立 P2P 战术链路');
      try {
        const { OnlineBattle: OnlineBattleCtor } = await import('../net/onlineBattle');
        if (this.active && this.onlineMode) {
          this.online = new OnlineBattleCtor({
            code: this.onlineOptions.code,
            role: this.onlineOptions.role,
            game: this,
            localNick: this.onlineOptions.localNick ?? this.playerName,
            onOpponentName: (nick) => {
              this.opponentName = normalizeNickname(nick) || this.opponentName;
              this.onlineOptions?.onOpponentName?.(this.opponentName);
            },
            onStatus: this.onlineOptions.onStatus,
          });
          void this.online.start();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.onlineOptions?.onStatus?.('error', `联机模块加载失败：${message}`);
      }
    }

    // 默认隐藏系统鼠标指针：按住 Alt 呼出（便于点击顶栏 / 暂停 / 缩放按钮）
    document.body.classList.add('ta-cursor-hidden');
    this.initialized = true;
    (window as unknown as { __gameApp?: GameApp }).__gameApp = this;
    this.canvas.focus({ preventScroll: true });
    if (document.hasFocus()) window.focus();
    // 若页面是在后台标签页中加载的，等切回前台再启动模拟与音频，避免后台出声
    if (document.hidden) this.setActive(false);
    report(1, '战场就绪', '正在进入战场');
  }

  /** 联机模式：等待连接期间暂停；地图与配装双方固定，禁止改动 */
  private applyOnlineModeUi(): void {
    if (!this.onlineOptions) return;
    this.paused = true;
    this.mapSelect.disabled = true;
    this.profileSelect.disabled = true;
    this.enemyFireCheck.disabled = true;
    this.resetBtn.style.display = 'none';
    this.pauseBtn.style.display = 'none';
    const hintEl = document.querySelector<HTMLElement>('.game-hint');
    if (hintEl) {
      const detLabel = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '—';
      const visionLabel = this.bindings.detectorVision ? formatKeyCode(this.bindings.detectorVision) : '—';
      const baseHint = `WASD / 方向键 驾驶 · 鼠标瞄准 · 左键 / 空格 开火 · ${detLabel} 探测 · ${visionLabel} 探测视野`;
      hintEl.textContent = `${baseHint} · 四角抢星升阶 · 车头恒朝屏幕上方 · 按住 Alt 显示鼠标 · P2P 联机对战`;
    }
  }

  /** 等待第一帧渲染完成：加载界面在它 resolve 后才退场 */
  private waitForFirstFrame(): Promise<void> {
    if (this.firstFrameReady) return Promise.resolve();
    return new Promise<void>((resolve) => this.firstFrameWaiters.push(resolve));
  }

  private markFirstFrame(): void {
    if (this.firstFrameReady) return;
    this.firstFrameReady = true;
    for (const resolve of this.firstFrameWaiters) resolve();
    this.firstFrameWaiters.length = 0;
  }

  /**
   * 换图：先亮出忙碌提示，让出一帧后再执行同步重建。
   * 加载界面由页面通过 onBusy 控制（beta 页顶部战术忙碌条）。
   */
  private async reloadMapAsync(biome: BiomeId): Promise<void> {
    if (this.mapReloading) return;
    this.mapReloading = true;
    this.onBusy?.(true, '正在生成战场…');
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      this.loadMap(biome);
    } finally {
      this.mapReloading = false;
      this.onBusy?.(false);
    }
  }

  /** 重置战场：同样先展示忙碌提示，避免点击后画面长时间无反馈 */
  private async resetBattleWithFeedback(): Promise<void> {
    if (this.online) return;
    this.onBusy?.(true, '正在重建战场…');
    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      this.resetBattle();
    } finally {
      this.onBusy?.(false);
    }
  }

  /* ───────────────────────── P2P 联机接口 ───────────────────────── */

  /** OnlineBattle 每个锁步帧调用：本地输入 → 己方，远程输入 → 敌方 */
  advanceOnlineStep(local: OnlineInputSnapshot, remote: OnlineInputSnapshot): void {
    this.sim.step({
      dt: 1 / 60,
      chassisIntent: local.intent,
      mouseAim: local.mouseAim,
      fireHeld: local.fireHeld,
      chargeHeld: local.chargeHeld,
      detectorHeld: local.detectorHeld,
      enemyControlled: true,
      enemyChassisIntent: remote.intent,
      enemyMouseAim: remote.mouseAim,
      enemyFireHeld: remote.fireHeld,
      enemyChargeHeld: remote.chargeHeld,
      enemyDetectorHeld: remote.detectorHeld,
    });
    this.handleEvents(this.sim.drainEvents());
    this.stepEffects(1 / 60);
  }

  getOnlineMapWidth(): number {
    return this.sim.map.width;
  }

  /** 联机对手离开：敌方由本地 AI 接管，停止锁步等待并继续本局 */
  handleOnlinePeerLeft(): void {
    if (!this.onlineMode) return;
    this.sim.setEnemyAutopilot(true);
    this.online = null;
    this.paused = false;
    this.showBuildNotice('对手已离开 · AI 接管对局');
  }

  setOnlinePaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!paused) {
      // 车库选择关闭后重新把输入焦点交还画布，并清掉选择期间的残留按键，
      // 避免点击确认按钮后 WASD 仍被按钮 / iframe 焦点截获。
      this.pressed.clear();
      this.mouseDown = false;
      this.chargeHeld = false;
      this.touchIntent = null;
      this.touchControls?.reset();
      this.clearTouchInputs();
      if (this.active) this.canvas.focus({ preventScroll: true });
    }
  }

  /** 清空触屏各按键状态（车库切换 / 失焦 / 销毁时调用） */
  private clearTouchInputs(): void {
    this.touchFireHeld = false;
    this.touchChargeHeld = false;
    this.touchDetectorHeld = false;
    this.touchVisionRequested = false;
    this.touchTurretTurn = 0;
    this.aimPointerId = null;
  }

  /**
   * 战斗准备阶段（车库选择栏）替换本场车库：
   * 不重建地图，直接把所选 6 台队列写入 GameSim 并部署第 1 台。
   */
  applyGarageSelection(lineup: UnitBlueprint[], startIndex = 0): void {
    if (lineup.length === 0) return;
    this.playerGarage = reorderLineupForStart(lineup, startIndex);
    this.blueprint = this.playerGarage[0]!;
    this.sim.setPlayerGarage(this.playerGarage);
    this.rebuildWeaponSelects();
    this.profileSelect.value = this.blueprint.profile;
    this.afterUnitRebuilt();
    this.pressed.clear();
    this.mouseDown = false;
    this.chargeHeld = false;
    this.touchIntent = null;
    this.touchControls?.reset();
    this.clearTouchInputs();
    if (this.active) this.canvas.focus({ preventScroll: true });
    this.triggerDeployFx();
  }

  destroy(): void {
    this.active = false;
    this.touchControls?.destroy();
    this.touchControls = null;
    this.touchIntent = null;
    this.clearTouchInputs();
    document.body.classList.remove('ta-cursor-hidden');
    this.settingsOverlay?.remove();
    this.settingsOverlay = null;
    this.aiTakeoverBadge?.remove();
    this.aiTakeoverBadge = null;
    this.spectatorBar?.remove();
    this.spectatorBar = null;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.onWindowResize);
    this.mapAnimation?.stop();
    this.mapAnimation = null;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerCancel);
    window.removeEventListener('pointerdown', this.onWindowPointerDown, true);
    this.audio?.chassis.dispose();
    this.audio?.weapon.dispose();
    this.audio?.turret.dispose();
    this.audio?.charge.dispose();
    this.audio?.base.stopAll();
    this.audio?.outcome.dispose();
    this.audio?.wall.dispose();
    this.audio?.tankCombat.dispose();
    this.audio?.star.dispose();
    this.audio?.detector.dispose();
    this.audio?.mapMusic.dispose();
    this.battleNoticeAudio?.dispose();
    this.battleNoticeAudio = null;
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
    this.touchIntent = null;
    this.touchControls?.reset();
    if (active) {
      document.body.classList.add('ta-cursor-hidden');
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
      document.body.classList.remove('ta-cursor-hidden');
      cancelAnimationFrame(this.rafId);
      if (this.audio) {
        this.audio.chassis.stopAll(true);
        this.audio.weapon.stopAll(true);
        this.audio.turret.stopAll(true);
        this.audio.charge.stopAll(true);
        this.audio.base.stopAll();
        this.audio.outcome.stopAll();
        this.audio.wall.stopAll();
        this.audio.tankCombat.stopAll();
        this.audio.star.stopAll();
        this.audio.detector.stopAll();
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

  /** 网页端默认视野：窄屏 / 手机竖屏拉远镜头，保证能看到足够战场范围 */
  private defaultCameraZoom(): number {
    if (this.viewW > 0 && this.viewH > this.viewW * 1.15) return 0.62;
    return CAMERA_DEFAULT_ZOOM;
  }

  /** 调整目标视角倍率（按钮 / 滚轮）：steps > 0 放大、< 0 缩小，每步 1.09 倍；返回目标倍率 */
  adjustZoom(steps: number): number {
    if (!Number.isFinite(steps) || steps === 0) return this.targetZoom;
    if (this.zoomAutoReturn) {
      this.zoomAutoReturn = false;
      this.targetZoom = this.zoom;
    }
    this.targetZoom = clamp(
      this.targetZoom *
        CAMERA_WHEEL_STEP ** clamp(steps * this.controlSettings.sensitivity.zoomSpeed, -6, 6),
      CAMERA_MIN_ZOOM,
      CAMERA_MAX_ZOOM,
    );
    this.zoomHold = CAMERA_WHEEL_HOLD;
    this.zoomIdle = 0;
    return this.targetZoom;
  }

  /** 平滑回到默认视野（桌面 1.0× / 手机竖屏 0.62×） */
  resetZoom(): void {
    this.targetZoom = this.defaultCameraZoom();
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

  /** 战斗音乐下拉：自动（按地图）+ 关 + 六首已烘焙曲目（public/assets/maps/battle-redesign/<id>.wav） */
  private populateBattleMusicSelect(): void {
    this.battleMusicSelect.innerHTML = '';
    const auto = document.createElement('option');
    auto.value = '__auto__';
    auto.textContent = '自动（按地图匹配）';
    this.battleMusicSelect.append(auto);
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
    this.battleMusicSelect.value = '__auto__';
  }

  /** 当前地图应播放的战斗音乐 ID（自动模式读取 BIOME_BATTLE_MUSIC） */
  private battleMusicIdForMap(): string {
    const selected = this.battleMusicSelect.value;
    return selected === '__auto__' ? getBattleMusicForBiome(this.biome) : selected;
  }

  /** 进入战场 / 切图：按地图自动切换战斗音乐，环境音乐与战斗音乐互斥 */
  private syncBattleMusicForMap(): void {
    this.setBattleMusic(this.battleMusicIdForMap());
    this.syncBattleMusic();
  }

  private rebuildWeaponSelects(): void {
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const slotCount = Math.max(nativeCount, this.blueprint.slots.length);
    const assembled = assembleUnit(this.blueprint);
    const hasSecondary = assembled.slots.some((slot) => slot.role === 'secondary');
    this.weaponsEl.innerHTML = '';
    for (let i = 0; i < slotCount; i += 1) {
      const row = document.createElement('label');
      row.className = 'gp-weapon-row';
      const label = document.createElement('span');
      const roleLabel = i === 0 ? '主炮位' : i === 1 ? '副炮位' : `扩展位 ${i + 1}`;
      const slotInfo = assembled.slots.find((slot) => slot.index === i);
      label.textContent = slotInfo?.role === 'secondary' ? `${roleLabel} · 副武器` : roleLabel;
      label.title =
        slotInfo?.role === 'secondary'
          ? '副武器：射速 ×50% · 散布 ×140%（重炮副武器射速 ×35%；单发伤害 / 穿深保持武器目录值）'
          : hasSecondary && slotInfo?.role === 'primary'
            ? '存在副武器：主武器射速 ×80% · 散布 ×130%'
            : '';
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
    this.prepareMap(biome);
    this.applyMapVisuals();
  }

  /** 阶段 A：生成地图数据 + 构建战斗模拟（CPU 密集，加载界面在此前更新阶段文案） */
  private prepareMap(biome: BiomeId): void {
    this.biome = biome;
    const rawMap = buildMapByBiome(biome);
    this.sim = new GameSim({
      map: rawMap,
      playerBlueprint: this.blueprint,
      ...(this.playerGarage && this.playerGarage.length > 0 ? { playerGarage: this.playerGarage } : {}),
      enemyBlueprint: this.enemyBlueprint,
      deterministic: this.onlineMode,
      ...(this.onlineMode || !this.teamOptions ? {} : { team: this.teamOptions }),
    });
    // 主界面自动瞄准设置：单机 / 人机对战中由玩家本地 AI 辅助，联机保持确定性
    if (!this.onlineMode) this.sim.setPlayerAutoAim(this.autoAimEnabled);
    // 有效地图 = 原地图 + 双方基地城墙体（底图渲染 / 碰撞 / 弹道统一口径）
    this.map = this.sim.map;
    this.mapBackdrop = null;
    this.wallFx.reset();
    this.wallDamageLevels.clear();
    this.pendingWallDestroyWeapons.clear();
    this.wallGeometries = new Map(this.map.walls.map((w) => [w.id, w]));
  }

  /** 阶段 B：绘制离屏底图、接小地图、刷新 HUD 与入场演出 */
  private applyMapVisuals(): void {
    this.mapBase = this.renderMapBaseCanvas();
    this.minimap.setMap(this.map);
    this.rebuildWeaponSelects();
    this.profileSelect.value = this.blueprint.profile;
    this.afterUnitRebuilt();
    // 进入战场：双方停机坪播放「加入战斗」部署序列 + 顶部 ENGAGE 横幅
    // 车库选择栏预览模式先不播放，等玩家确认车库后再部署
    if (!this.previewMode) this.triggerDeployFx();
    this.syncBattleMusicForMap();
  }

  private renderMapBaseCanvas(): HTMLCanvasElement {
    this.mapAnimation?.stop();
    this.mapAnimation = null;
    const pxPerCell = Math.min(CELL, MAP_BASE_MAX_PX / Math.max(this.map.width, this.map.height));
    this.mapBasePxPerCell = pxPerCell;
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(this.map.width * pxPerCell));
    off.height = Math.max(1, Math.round(this.map.height * pxPerCell));
    const ctx = off.getContext('2d');
    if (!ctx) throw new Error('无法创建地图离屏画布');
    if (this.texturedMapEnabled) {
      // 贴图化底图 + 河流 / 岩浆动态层：静态地面只渲染一次，水流与熔岩由 startAnimatedTexturedMap 逐帧驱动。
      // 已受损墙体按逐墙档位切换到「受损 / 濒毁」贴图（裂缝、破口随掉血逐步出现）。
      // 战斗内不画外边界线：边缘羽化后淡入战场外围的模糊远景，物理阻挡由空气墙承担。
      this.mapAnimation = startAnimatedTexturedMap(off, this.map, {
        view: { x0: 0, y0: 0, w: this.map.width, h: this.map.height },
        border: false,
        edgeFeather: MAP_EDGE_FEATHER_CELLS,
        edgeFeatherHold: MAP_EDGE_FEATHER_HOLD_CELLS,
        ...(this.wallDamageLevels.size > 0 ? { wallDamage: this.wallDamageLevels } : {}),
      });
    } else {
      renderMapBase(ctx, this.map, false, CELL, false);
      applyEdgeFeather(
        off,
        MAP_EDGE_FEATHER_CELLS * pxPerCell,
        MAP_EDGE_FEATHER_HOLD_CELLS * pxPerCell,
      );
    }
    // 远景模糊拼贴由独立低分辨率底图生成一次（墙体受损重建底图时远景不变，无需重复合成）
    if (!this.mapBackdrop) this.mapBackdrop = this.renderMapBackdropCanvas();
    return off;
  }

  /** 生成战场外围远景的源图：低分辨率底图（模糊后细节全部丢失，用小图控制内存与生成耗时） */
  private renderMapBackdropCanvas(): HTMLCanvasElement {
    const width = 512;
    const height = Math.max(1, Math.round((width * this.map.height) / this.map.width));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    if (this.texturedMapEnabled) {
      renderTexturedMap(ctx, this.map, {
        view: { x0: 0, y0: 0, w: this.map.width, h: this.map.height },
        border: false,
        spawns: false,
        landmarks: false,
        frame: false,
      });
    } else {
      // 线框底图模式：远景沿用同一套线框风格，避免关闭贴图后外围突然变成另一套美术
      renderMapBase(ctx, this.map, false, width / this.map.width, false);
    }
    return buildMapBackdrop(canvas);
  }

  /** 单位重建 / 切图 / 重置后：清空特效、镜头回位、音频声部重新绑定 */
  private afterUnitRebuilt(): void {
    this.finaleShown = false;
    this.finaleAt = 0;
    this.battleResultReported = false;
    // 切图 / 重置 / 换装后视角回到默认视野（手机竖屏自动拉远）
    const defaultZoom = this.defaultCameraZoom();
    this.zoom = defaultZoom;
    this.targetZoom = defaultZoom;
    this.zoomIdle = 0;
    this.zoomHold = 0;
    this.stopZoomAnimation();
    this.zoomAutoReturn = false;
    this.wheelAccum = 0;
    this.touchTurretTurn = 0;
    this.touchTurretAimAngle = null;
    this.touchTurretAimActive = false;
    this.playerWasAlive = true;
    this.respawnCam = null;
    this.sparks = [];
    this.floats = [];
    this.starBursts = [];
    this.starAscensions = [];
    this.spawnSequences = [];
    this.spawnBanner = null;
    this.battleNotices = [];
    this.baseFx.reset();
    this.explosions = [];
    this.scorches = [];
    this.hitImpacts = [];
    this.hitMarkers = [];
    this.damageDirections = [];
    this.tankHitFlash = { player: 0, enemy: 0 };
    this.damageVignette = 0;
    this.camShake = { age: 0, life: 0, amp: 0 };
    this.reloadStartFx = { slotIndex: -1, age: 0, life: 0 };
    this.reloadDoneFx = { age: 0, life: 0 };
    this.reloadSmokes = [];
    this.chargeBursts = [];
    this.reloadCueStages.clear();
    this.assistRipples = [];
    this.convergeFx = [];
    this.secondaryAimOffset.clear();
    this.snapWasActive = false;
    this.lastStarSpawnCueAt = -10;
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
      this.audio.charge.stopAll(true);
      this.audio.base.stopAll();
      this.audio.outcome.stopAll();
      this.audio.wall.stopAll();
      this.audio.tankCombat.stopAll();
      this.audio.star.stopAll();
      this.audio.detector.stopAll();
      if (this.audioUnlocked) this.setupTurretVoices();
    }
    this.resetDetectorAudioTracking();
    this.syncTouchDetectorUi();
  }

  /** 同步触屏探测器按键：安装并可用时显示「探测 / 视野」，被击毁或换装后隐藏 */
  private syncTouchDetectorUi(): void {
    if (!this.touchControls) return;
    const detector = this.sim.player.detector;
    const installed = Boolean(detector && isDetectorOperational(detector.state));
    this.touchControls.setDetectorState(installed, this.detectorVisionOpen && installed);
  }

  /* ───────────────────────── 事件绑定 ───────────────────────── */

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerCancel);
    window.addEventListener('pointerdown', this.onWindowPointerDown, true);
    this.canvas.tabIndex = 0;

    this.canvas.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseCss.x = ev.clientX - rect.left;
      this.mouseCss.y = ev.clientY - rect.top;
      this.pointerInside = true;
    });
    this.canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.button !== 2) return;
      this.canvas.focus({ preventScroll: true });
      this.blurActiveControl();
      if (ev.button === 0) this.mouseDown = true;
      else this.chargeHeld = true;
      if (ev.pointerType === 'touch') {
        this.aimPointerId = ev.pointerId;
        // 手指在画布上重新瞄准时，退出炮塔按键的相对瞄准模式
        this.touchTurretAimActive = false;
      }
      this.pointerInside = true;
      const rect = this.canvas.getBoundingClientRect();
      this.mouseCss.x = ev.clientX - rect.left;
      this.mouseCss.y = ev.clientY - rect.top;
      this.ensureAudio();
      ev.preventDefault();
    });
    // 触摸瞄准的手指抬起只结束自己的开火；虚拟摇杆 / 开火键由 TouchControls 独立维护
    const releaseAim = (ev: PointerEvent): void => {
      if (this.aimPointerId === null || ev.pointerId !== this.aimPointerId) return;
      this.aimPointerId = null;
      this.mouseDown = false;
    };
    this.canvas.addEventListener('pointerup', releaseAim);
    this.canvas.addEventListener('pointercancel', releaseAim);
    this.canvas.addEventListener('pointerleave', () => {
      this.pointerInside = false;
    });
    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    // 鼠标滚轮缩放地图视角（1.0× ～ 2.4×，每档 1.09 倍）：只响应指针在战场内滚动
    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        if (!this.active) return;
        const dy = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
        if (!Number.isFinite(dy) || dy === 0) return;
        if (this.wheelAccum !== 0 && Math.sign(dy) !== Math.sign(this.wheelAccum)) this.wheelAccum = 0;
        this.wheelAccum = clamp(this.wheelAccum + dy, -CAMERA_WHEEL_THRESHOLD * 4, CAMERA_WHEEL_THRESHOLD * 4);
        // 每次滚轮事件最多缩放一档：触控板惯性 / 大 delta 事件不能一下甩到最大或最小
        if (Math.abs(this.wheelAccum) < CAMERA_WHEEL_THRESHOLD) return;
        const dir = this.wheelAccum < 0 ? 1 : -1;
        this.wheelAccum = 0;
        this.adjustZoom(dir);
      },
      { passive: false },
    );

    this.mapSelect.addEventListener('change', () => {
      const value = this.mapSelect.value;
      if (isBiomePresetId(value)) void this.reloadMapAsync(value);
      this.blurActiveControl();
    });
    this.profileSelect.addEventListener('change', () => {
      const value = this.profileSelect.value as UnitBlueprint['profile'];
      if (value in CHASSIS_MODELS) this.setProfile(value);
      this.blurActiveControl();
    });
    this.resetBtn.addEventListener('click', () => {
      void this.resetBattleWithFeedback();
      this.blurActiveControl();
    });
    this.pauseBtn.addEventListener('click', () => {
      this.togglePause();
      this.blurActiveControl();
    });
    document.getElementById('g-settings')?.addEventListener('click', () => {
      this.openGameSettings();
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
        this.audio.charge.stopAll(true);
        this.audio.base.stopAll();
        this.audio.outcome.stopAll();
        this.audio.wall.stopAll();
        this.audio.tankCombat.stopAll();
        this.audio.star.stopAll();
        this.audio.detector.stopAll();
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
      // 底图风格切换后远景也要换成对应风格
      this.mapBackdrop = null;
      this.mapBase = this.renderMapBaseCanvas();
      this.blurActiveControl();
    });
    this.battleMusicSelect.addEventListener('change', () => {
      this.syncBattleMusicForMap();
      this.blurActiveControl();
    });

    // 手机 / 平板：创建虚拟摇杆与战斗按键，否则进入战斗后无法移动。
    // 玩家可在主界面设置中选择「自动 / 触屏 / 桌面」；自动模式同时检查 pointer 与 maxTouchPoints。
    if (this.useTouchControls()) {
      this.touchControls = new TouchControls(document.body, {
        onIntent: (intent) => {
          this.touchIntent = intent;
        },
        onFire: (held) => {
          this.touchFireHeld = held;
          if (held) this.ensureAudio();
        },
        onCharge: (held) => {
          this.touchChargeHeld = held;
          if (held) this.ensureAudio();
        },
        onDetector: (held) => {
          this.touchDetectorHeld = held;
          if (held) this.ensureAudio();
        },
        onDetectorVision: () => {
          this.touchVisionRequested = true;
          this.ensureAudio();
        },
        onTurretTurn: (direction) => {
          this.touchTurretTurn = direction;
          if (direction !== 0) this.ensureAudio();
        },
        sensitivity: {
          move: this.controlSettings.sensitivity.joystickMove,
          turn: this.controlSettings.sensitivity.joystickTurn,
          deadzone: this.controlSettings.sensitivity.joystickDeadzone,
        },
      });
      this.syncTouchDetectorUi();
    }

    this.buildGameSettingsUi();
  }

  /** 把当前灵敏度设置同步到触屏摇杆（镜头 / 炮塔 / 缩放读取 controlSettings，实时生效） */
  private applyControlSensitivity(): void {
    this.touchControls?.setSensitivity({
      move: this.controlSettings.sensitivity.joystickMove,
      turn: this.controlSettings.sensitivity.joystickTurn,
      deadzone: this.controlSettings.sensitivity.joystickDeadzone,
    });
  }

  /** 主界面「移动端适配」：auto 自动检测 / touch 强制触屏 / desktop 强制桌面 */
  private useTouchControls(): boolean {
    const mode = this.controlSettings.mobileMode;
    if (mode === 'touch') return true;
    if (mode === 'desktop') return false;
    const coarsePointer = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    return coarsePointer || navigator.maxTouchPoints > 0;
  }

  /** 面板控件操作后移除焦点，避免后续 WASD / 空格 被表单控件截获 */
  private blurActiveControl(): void {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
  }

  /** 创建对局内 ESC 设置浮层（只在首次进入时创建，所有 GameApp 入口通用） */
  private buildGameSettingsUi(): void {
    if (this.settingsOverlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'game-settings-overlay';
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="game-settings-panel" role="dialog" aria-modal="true" aria-labelledby="gs-title">
        <div class="gs-header">
          <div><div class="gs-kicker">BATTLE SETTINGS</div><h2 id="gs-title">对局设置</h2></div>
          <button type="button" class="gs-close" data-gs-close aria-label="关闭设置">×</button>
        </div>
        <div class="gs-body">
          <div class="gs-meta"><span>战场</span><strong data-gs-map></strong></div>
          <div class="gs-sens">
            <div class="gs-sens-head"><b>战斗灵敏度</b><small>拖动即时生效 · 100% 为默认手感</small></div>
            <label class="gs-sens-row">
              <span>镜头跟随</span>
              <input type="range" data-gs-sens="cameraFollow" min="30" max="200" step="5" />
              <output data-gs-sens-out="cameraFollow">100%</output>
            </label>
            <label class="gs-sens-row">
              <span>炮塔转向</span>
              <input type="range" data-gs-sens="turretTurn" min="30" max="200" step="5" />
              <output data-gs-sens-out="turretTurn">100%</output>
            </label>
            <label class="gs-sens-row">
              <span>摇杆移动</span>
              <input type="range" data-gs-sens="joystickMove" min="30" max="200" step="5" />
              <output data-gs-sens-out="joystickMove">100%</output>
            </label>
            <label class="gs-sens-row">
              <span>摇杆转向</span>
              <input type="range" data-gs-sens="joystickTurn" min="30" max="200" step="5" />
              <output data-gs-sens-out="joystickTurn">100%</output>
            </label>
            <label class="gs-sens-row">
              <span>摇杆死区</span>
              <input type="range" data-gs-sens="joystickDeadzone" min="0" max="30" step="1" />
              <output data-gs-sens-out="joystickDeadzone">12%</output>
            </label>
            <label class="gs-sens-row">
              <span>缩放速度</span>
              <input type="range" data-gs-sens="zoomSpeed" min="30" max="200" step="5" />
              <output data-gs-sens-out="zoomSpeed">100%</output>
            </label>
          </div>
          <label class="gs-toggle">
            <span><b>音效</b><small>引擎 / 武器 / 战斗音乐</small></span>
            <input type="checkbox" data-gs-sound />
          </label>
          <label class="gs-toggle">
            <span><b>自动瞄准</b><small>复用 AI 目标选择与提前量，玩家仍可驾驶 / 开火</small></span>
            <input type="checkbox" data-gs-autoaim />
          </label>
          <p class="gs-note">按 <b>Esc</b> 可随时打开设置。退出会返回主界面；联机对局会由对手端 AI 接管你的坦克。</p>
        </div>
        <div class="gs-actions">
          <button type="button" class="gs-btn gs-btn-primary" data-gs-resume>继续对局</button>
          <button type="button" class="gs-btn gs-btn-danger" data-gs-exit>退出游戏（返回主界面）</button>
        </div>
      </div>`;
    document.body.append(overlay);
    this.settingsOverlay = overlay;

    const badge = document.createElement('div');
    badge.className = 'game-ai-takeover-badge';
    badge.hidden = true;
    badge.textContent = 'AI 接管中 · 按 Esc 可重新接管';
    document.body.append(badge);
    this.aiTakeoverBadge = badge;

    const spectatorBar = document.createElement('div');
    spectatorBar.className = 'game-spectator-bar';
    spectatorBar.hidden = true;
    spectatorBar.innerHTML =
      '<span class="game-spectator-label">观战中</span>' +
      '<span class="game-spectator-target" data-spectator-target>战场推进中</span>' +
      '<button type="button" data-spectator-prev>上一视角</button>' +
      '<button type="button" data-spectator-next>下一视角</button>';
    document.body.append(spectatorBar);
    this.spectatorBar = spectatorBar;
    spectatorBar.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement;
      if (target.closest('[data-spectator-prev]')) this.cycleSpectatorTarget(-1);
      else if (target.closest('[data-spectator-next]')) this.cycleSpectatorTarget(1);
    });

    overlay.addEventListener('click', (ev) => {
      const target = ev.target as HTMLElement;
      if (target === overlay || target.closest('[data-gs-close]')) {
        this.closeGameSettings();
        return;
      }
      if (target.closest('[data-gs-resume]')) {
        if (this.playerAiTakeover) this.resumePlayerControl();
        else this.closeGameSettings();
        return;
      }
      if (target.closest('[data-gs-exit]')) this.exitGameToMainMenu();
    });
    overlay.querySelector<HTMLInputElement>('[data-gs-sound]')?.addEventListener('change', (ev) => {
      const checked = (ev.target as HTMLInputElement).checked;
      this.soundCheck.checked = checked;
      this.soundCheck.dispatchEvent(new Event('change'));
    });
    overlay.querySelector<HTMLInputElement>('[data-gs-autoaim]')?.addEventListener('change', (ev) => {
      const checked = (ev.target as HTMLInputElement).checked;
      this.autoAimEnabled = checked;
      this.sim.setPlayerAutoAim(checked);
      savePlayerControls({ ...this.controlSettings, autoAim: checked });
      this.refreshGameSettingsUi();
    });
    for (const input of overlay.querySelectorAll<HTMLInputElement>('input[data-gs-sens]')) {
      input.addEventListener('input', () => {
        const key = input.dataset.gsSens as keyof ControlSensitivity | undefined;
        if (!key) return;
        const raw = Number(input.value);
        if (!Number.isFinite(raw)) return;
        const value =
          key === 'joystickDeadzone'
            ? Math.min(0.3, Math.max(0, raw / 100))
            : Math.min(2, Math.max(0.3, raw / 100));
        this.controlSettings.sensitivity[key] = value;
        const output = overlay.querySelector<HTMLOutputElement>(`[data-gs-sens-out="${key}"]`);
        if (output) output.textContent = `${Math.round(raw)}%`;
        savePlayerControls(this.controlSettings);
        this.applyControlSensitivity();
      });
    }
  }

  private refreshGameSettingsUi(): void {
    const overlay = this.settingsOverlay;
    if (!overlay) return;
    const mapEl = overlay.querySelector<HTMLElement>('[data-gs-map]');
    if (mapEl) mapEl.textContent = getMapMeta(this.biome).name;
    const sound = overlay.querySelector<HTMLInputElement>('[data-gs-sound]');
    if (sound) sound.checked = this.soundCheck.checked;
    const autoAim = overlay.querySelector<HTMLInputElement>('[data-gs-autoaim]');
    if (autoAim) {
      autoAim.checked = this.autoAimEnabled || this.playerAiTakeover;
      autoAim.disabled = this.playerAiTakeover || this.onlineMode;
    }
    for (const input of overlay.querySelectorAll<HTMLInputElement>('input[data-gs-sens]')) {
      const key = input.dataset.gsSens as keyof ControlSensitivity | undefined;
      if (!key) continue;
      const percent = Math.round(this.controlSettings.sensitivity[key] * 100);
      input.value = String(percent);
      const output = overlay.querySelector<HTMLOutputElement>(`[data-gs-sens-out="${key}"]`);
      if (output) output.textContent = `${percent}%`;
    }
    const resume = overlay.querySelector<HTMLButtonElement>('[data-gs-resume]');
    if (resume) resume.textContent = this.playerAiTakeover ? '重新接管坦克' : '继续对局';
    const exit = overlay.querySelector<HTMLButtonElement>('[data-gs-exit]');
    if (exit) exit.hidden = this.playerAiTakeover;
    this.syncAiTakeoverBadge();
  }

  private openGameSettings(): void {
    if (!this.settingsOverlay || this.settingsOpen) return;
    this.settingsOpen = true;
    this.settingsPausedBefore = this.paused;
    this.paused = true;
    this.pressed.clear();
    this.mouseDown = false;
    this.chargeHeld = false;
    this.refreshGameSettingsUi();
    this.settingsOverlay.hidden = false;
    // 按 Esc 打开设置时明确呼出系统鼠标指针，便于点击设置项
    this.setAltCursor(true);
    this.settingsOverlay.querySelector<HTMLButtonElement>('[data-gs-resume]')?.focus();
  }

  private closeGameSettings(): void {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    if (this.settingsOverlay) this.settingsOverlay.hidden = true;
    this.paused = this.settingsPausedBefore;
    this.setAltCursor(false);
    this.canvas.focus({ preventScroll: true });
    this.refreshGameSettingsUi();
  }

  private toggleGameSettings(): void {
    if (this.settingsOpen) this.closeGameSettings();
    else this.openGameSettings();
  }

  /** 退出游戏：直接回主界面；联机对局由对端 AI 接管本机坦克 */
  private exitGameToMainMenu(): void {
    // 先让对端收到 bye，避免它停留在等待输入状态
    void this.online?.destroy();
    this.online = null;
    if (window.parent !== window) {
      const target = window.location.origin === 'null' ? '*' : window.location.origin;
      window.parent.postMessage({ type: 'ta-battle-exit' }, target);
      return;
    }
    const local = document.body.dataset.local === '1' || new URLSearchParams(window.location.search).get('local') === '1';
    window.location.href = local ? './local.html' : './menu.html';
  }

  /** 玩家所有车库坦克耗尽后进入观战：镜头跟随仍在场的友军 / 敌方单位 */
  private maybeEnterSpectator(): void {
    if (this.spectatorActive || this.sim.player.alive || !this.sim.playerEliminated) return;
    this.spectatorActive = true;
    this.spectatorTargetKey = null;
    this.respawnCam = null;
    this.playerWasAlive = false;
    this.paused = false;
    this.viewAngle = 0;
    this.detectorVisionOpen = false;
    if (this.spectatorBar) this.spectatorBar.hidden = false;
    this.updateSpectatorTarget();
    this.showBuildNotice('观战模式 · 所有可用坦克已耗尽');
  }

  private exitSpectator(): void {
    this.spectatorActive = false;
    this.spectatorTargetKey = null;
    if (this.spectatorBar) this.spectatorBar.hidden = true;
  }

  /** 观战目标：优先当前目标，否则取任意存活友军 / 敌方单位 */
  private spectatorFocus(): { x: number; y: number } {
    const candidates = this.sim.units.filter((unit) => unit.tank.alive && !unit.isPlayer);
    let target = candidates.find((unit) => unit.key === this.spectatorTargetKey);
    if (!target && candidates.length > 0) {
      target = candidates[0];
      this.spectatorTargetKey = target.key;
      this.updateSpectatorTarget();
    }
    return target ? { x: target.sim.x, y: target.sim.y } : this.sim.baseBattle.getSpawn('player');
  }

  private updateSpectatorTarget(): void {
    if (!this.spectatorBar) return;
    const target = this.sim.units.find((unit) => unit.key === this.spectatorTargetKey && unit.tank.alive);
    const label = this.spectatorBar.querySelector<HTMLElement>('[data-spectator-target]');
    if (label) {
      label.textContent = target
        ? `${target.side === 'player' ? '友军' : '敌方'}坦克`
        : '战场推进中';
    }
  }

  private cycleSpectatorTarget(direction: number): void {
    const candidates = this.sim.units.filter((unit) => unit.tank.alive && !unit.isPlayer);
    if (candidates.length === 0) return;
    const current = candidates.findIndex((unit) => unit.key === this.spectatorTargetKey);
    const next = (Math.max(0, current) + direction + candidates.length) % candidates.length;
    this.spectatorTargetKey = candidates[next]?.key ?? null;
    this.updateSpectatorTarget();
  }

  /** 退出游戏：不结束对局，把本机玩家交给 AI，继续观战；按 Esc 可重新接管 */
  private enterAiTakeover(): void {
    this.sim.setPlayerAutopilot(true);
    this.playerAiTakeover = true;
    this.settingsOpen = false;
    if (this.settingsOverlay) this.settingsOverlay.hidden = true;
    this.paused = false;
    this.pressed.clear();
    this.mouseDown = false;
    this.chargeHeld = false;
    this.setAltCursor(false);
    this.syncAiTakeoverBadge();
    this.canvas.focus({ preventScroll: true });
  }

  private resumePlayerControl(): void {
    this.sim.setPlayerAutopilot(false);
    this.playerAiTakeover = false;
    this.settingsOpen = false;
    if (this.settingsOverlay) this.settingsOverlay.hidden = true;
    this.paused = false;
    this.setAltCursor(false);
    this.syncAiTakeoverBadge();
    this.canvas.focus({ preventScroll: true });
  }

  private syncAiTakeoverBadge(): void {
    if (this.aiTakeoverBadge) this.aiTakeoverBadge.hidden = !this.playerAiTakeover;
  }

  private readonly onWindowPointerDown = (): void => {
    if (!this.active) return;
    this.ensureAudio();
  };

  private readonly onWindowPointerUp = (ev: PointerEvent): void => {
    if (!this.active) return;
    // 鼠标只处理自己的按键；触摸瞄准只清对应触点，避免抬起摇杆手指时打断开火键
    if (ev.pointerType === 'mouse') {
      if (ev.button === 0) this.mouseDown = false;
      if (ev.button === 2) this.chargeHeld = false;
      return;
    }
    if (this.aimPointerId !== null && ev.pointerId === this.aimPointerId) {
      this.aimPointerId = null;
      this.mouseDown = false;
    }
  };

  private readonly onWindowPointerCancel = (): void => {
    if (!this.active) return;
    this.aimPointerId = null;
    this.mouseDown = false;
    this.chargeHeld = false;
  };

  /** 按住 Alt 呼出系统鼠标指针，松开恢复隐藏 */
  private setAltCursor(visible: boolean): void {
    if (this.altCursorVisible === visible) return;
    this.altCursorVisible = visible;
    document.body.classList.toggle('ta-cursor-hidden', !visible);
  }

  private readonly onBlur = (): void => {
    this.pressed.clear();
    this.mouseDown = false;
    this.chargeHeld = false;
    this.touchControls?.reset();
    this.clearTouchInputs();
    this.setAltCursor(false);
  };

  /** 标签页切到后台 / 回到前台：暂停模拟、键盘与音频，避免多个标签页同时发声 */
  private readonly onVisibilityChange = (): void => {
    this.setActive(!document.hidden);
  };

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.active) return;
    if (ev.key === 'Alt') {
      this.setAltCursor(true);
      ev.preventDefault();
      return;
    }
    const code = resolveKeyboardCode(ev);
    if (!code) return;
    if (code === 'Escape') {
      ev.preventDefault();
      this.toggleGameSettings();
      return;
    }
    if (this.settingsOpen) return;
    if (this.spectatorActive) {
      if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Tab') {
        ev.preventDefault();
        this.cycleSpectatorTarget(code === 'ArrowLeft' ? -1 : 1);
        return;
      }
    }
    if (isEditableTarget(ev.target)) return;
    if (code === 'Space' || code.startsWith('Arrow')) ev.preventDefault();
    this.pressed.add(code);
    this.ensureAudio();
    if (ev.repeat) return;
    if (code === 'KeyR') void this.resetBattleWithFeedback();
    else if (code === 'KeyP') this.togglePause();
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    if (!this.active) return;
    if (ev.key === 'Alt') {
      this.setAltCursor(false);
      ev.preventDefault();
      return;
    }
    const code = resolveKeyboardCode(ev);
    if (code) this.pressed.delete(code);
  };

  private resetBattle(): void {
    if (this.online) return;
    this.exitSpectator();
    this.sim.reset();
    this.battleEngaged = false;
    if (this.battleMusic) {
      this.battleMusic.pause();
      this.battleMusic.currentTime = 0;
    }
    // 重置后回到“未交火”状态：恢复地图环境音，等下一次开火再切战斗音乐
    this.syncMapMusic();
    // 探测视野是战斗中的临时查看状态，重开时自动关闭
    this.detectorVisionOpen = false;
    this.detectorVisionKeyHeld = false;
    this.audio?.detector.stopAll();
    this.resetDetectorAudioTracking();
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

  /** 战斗开始 / 重置：全部单位停机坪播放「加入战斗」部署入场序列 + 顶部 ENGAGE 横幅 */
  private triggerDeployFx(): void {
    this.spawnSequences = this.sim.units.map((unit) => ({
      kind: 'deploy' as const,
      side: unit.side,
      x: unit.spawn.x,
      y: unit.spawn.y,
      age: 0,
      life: SPAWN_FEEDBACK.deploySequenceLife,
    }));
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
      audio.charge.unlock(),
      audio.base.unlock(),
      audio.outcome.unlock(),
      audio.wall.unlock(),
      audio.tankCombat.unlock(),
      audio.star.unlock(),
      audio.detector.unlock(),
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
        charge: new ChargeAudioPlayer(),
        base: new BaseDefenseAudioPlayer(),
        outcome: new OutcomeAudioPlayer(),
        wall: new WallAudioPlayer(),
        tankCombat: new TankCombatAudioPlayer(),
        star: new StarAudioPlayer(),
        detector: new DetectorAudioPlayer(),
        mapMusic: new MapMusicPlayer({ volume: 0.28 }),
      };
    }
    return this.audio;
  }

  /**
   * 各播放器都拥有独立的 AudioContext，浏览器最终会把它们直接相加输出；
   * 底盘 / 武器 / 音乐同时发声时若接近满刻度，会削波成刺耳的破音。
   * 这里统一留出明显的混音余量，保证多路叠加仍有足够动态空间。
   */
  private applyMasterVolumes(): void {
    if (!this.audio) return;
    const volume = this.soundEnabled ? 1 : 0;
    this.audio.chassis.setMasterVolume(0.48 * volume);
    this.audio.weapon.setMasterVolume(0.62 * volume);
    this.audio.turret.setMasterVolume(0.55 * volume);
    this.audio.charge.setMasterVolume(0.52 * volume);
    this.audio.base.setMasterVolume(0.45 * volume);
    this.audio.outcome.setMasterVolume(OUTCOME_GAME_MIX.masterVolume * 0.7 * volume);
    this.audio.wall.setMasterVolume(0.6 * volume);
    this.audio.tankCombat.setMasterVolume(0.62 * volume);
    this.audio.star.setMasterVolume(0.5 * volume);
    this.audio.detector.setMasterVolume(0.45 * volume);
    this.audio.mapMusic.setVolume(0.28 * volume);
    if (this.battleMusic) this.battleMusic.volume = clamp(0.3 * volume, 0, 1);
  }

  /** 同步地图环境音乐：音效开启且已解锁且未选战斗音乐时播放当前地图曲目（切图自动淡入淡出） */
  private syncMapMusic(): void {
    const audio = this.audio;
    if (!audio || !this.audioUnlocked) return;
    // 交火前继续播放地图环境音；首次交火后才让战斗音乐接管
    if (!this.soundEnabled || (this.battleTrackId && this.battleEngaged)) {
      // 交火瞬间让环境音乐快速淡出，避免和战斗音乐交叉重叠成“杂音”
      audio.mapMusic.stop(this.battleEngaged ? 0.06 : 0.25);
      return;
    }
    audio.mapMusic.setVolume(0.28);
    void audio.mapMusic.play(this.biome).catch(() => {
      // 环境音乐加载失败不影响游戏运行
    });
  }

  /** 确保战斗音乐 Audio 元素与当前曲目已就绪（仅在音频解锁后调用，避免首屏预下载） */
  private ensureBattleMusicSource(): void {
    if (!this.battleTrackId) return;
    if (!this.battleMusic) {
      const el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      el.volume = this.soundEnabled ? 0.34 : 0;
      this.battleMusic = el;
    }
    if (this.battleTrackSrcId !== this.battleTrackId) {
      this.battleTrackSrcId = this.battleTrackId;
      this.battleMusic.src = `./assets/maps/battle-redesign/${this.battleTrackId}.wav`;
      this.battleMusic.currentTime = 0;
    }
  }

  /** 切换战斗音乐（空字符串 = 关闭）；使用 public/assets/maps/battle-redesign 下的烘焙音频循环播放 */
  private setBattleMusic(id: string): void {
    if (!id) {
      this.battleTrackId = '';
      this.battleTrackSrcId = '';
      if (this.battleMusic) {
        this.battleMusic.pause();
        this.battleMusic.removeAttribute('src');
      }
      this.syncMapMusic();
      return;
    }
    this.battleTrackId = id;
    // 首次进入战场 / 车库阶段尚未交火：只记录曲目，等第一次开火后再播放
    if (!this.audioUnlocked || !this.soundEnabled || !this.battleEngaged) {
      this.syncMapMusic();
      return;
    }
    this.ensureBattleMusicSource();
    this.applyMasterVolumes();
    void this.battleMusic?.play().catch(() => {
      // 浏览器未允许自动播放时等待下一次用户点击（ensureAudio 会再次尝试）
    });
    // 战斗音乐接管后停掉地图环境音乐，避免两层音乐叠放
    this.syncMapMusic();
  }

  /** 同步战斗音乐：首次交火后才启动，避免开场阶段与加载 / 车库 / 环境音叠加 */
  private syncBattleMusic(): void {
    if (!this.audioUnlocked) return;
    if (!this.soundEnabled) {
      this.battleMusic?.pause();
      return;
    }
    if (!this.battleTrackId) return;
    if (!this.battleEngaged) {
      this.battleMusic?.pause();
      return;
    }
    this.ensureBattleMusicSource();
    this.applyMasterVolumes();
    this.syncMapMusic();
    void this.battleMusic?.play().catch(() => {});
  }

  /** 首次开火（玩家 / 敌方 / 基地炮塔）时标记交火，并启动战斗音乐 */
  private markBattleEngaged(): void {
    if (this.battleEngaged) return;
    this.battleEngaged = true;
    this.syncMapMusic();
    this.syncBattleMusic();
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
    // 反向换挡音效：在顿挫物理进入新一次换挡的当帧触发一次，与视觉表现同帧
    const reverseShift = this.sim.playerSim.reverseShift;
    const reverseShiftPhase = reverseShift?.phase ?? null;
    const shiftStarted = reverseShift !== undefined && this.lastReverseShiftPhase === null;
    this.lastReverseShiftPhase = reverseShiftPhase;

    if (!this.audioUnlocked || !this.soundEnabled || !this.audio) return;
    const audio = this.audio;
    const sim = this.sim;
    const player = sim.player;
    const chassisId = player.blueprint.profile;

    if (this.paused || !player.alive || this.sim.baseBattle.isOver) {
      audio.chassis.setDrive(chassisId, false, { running: false });
      audio.charge.stopAll(true);
      this.chargeAudioWeapon = null;
      this.chargeAudioReady = false;
      this.chargeAudioCooling = false;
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
    // 静止时不保持引擎怠速循环：进入对局 / 停下后不再持续播放低频底噪。
    const chassisAudible =
      Math.abs(motion.throttle) > 0.01 ||
      Math.abs(motion.speed) > 0.02 ||
      Math.abs(motion.turn) > 0.02;
    audio.chassis.setDrive(chassisId, chassisAudible, motion);
    if (shiftStarted) {
      // 反向换挡：动力源卸扭下沉 → 传动接合回弹（与顿挫物理/视觉同一拍）
      audio.chassis.trigger(chassisId, 'shift', reverseShift?.command ?? 1, motion);
    }

    for (const turret of player.turrets) {
      const ts = sim.playerSim.turrets.find((t) => t.slotIndex === turret.slotIndex);
      if (turret.turretSpec) {
        audio.turret.setTargetOmega(this.voiceKey(turret.slotIndex), ts?.omega ?? 0);
      }
      if (turret.weapon) {
        audio.weapon.setTriggerHeld(turret.weapon.id, fireHeld);
      }
    }
    this.updateChargeAudio(player);
  }

  /** 平台蓄力音效：开始 / 随进度变调 / 满蓄提示 / 冷却结束泄压 */
  private updateChargeAudio(player: TankRuntime): void {
    const audio = this.audio;
    if (!audio) return;
    const weaponTurret = player.turrets.find((t) => t.weapon && getTurretChargeSpec(t.weaponId));
    const progress = player.chargeDuration > 0 ? clamp(player.charge / player.chargeDuration, 0, 1) : 0;
    if (player.chargeActive && weaponTurret?.weapon) {
      if (this.chargeAudioWeapon !== weaponTurret.weapon.id) {
        audio.charge.startCharge('player-charge', weaponTurret.weapon.id);
        this.chargeAudioWeapon = weaponTurret.weapon.id;
        this.chargeAudioReady = false;
      }
      audio.charge.updateCharge('player-charge', progress);
      if (progress >= 1 - 1e-6 && !this.chargeAudioReady) {
        audio.charge.playReady('player-charge', weaponTurret.weapon.id);
        this.chargeAudioReady = true;
      }
    } else if (this.chargeAudioWeapon) {
      audio.charge.stopCharge('player-charge', true);
      this.chargeAudioWeapon = null;
      this.chargeAudioReady = false;
    }
    if (this.chargeAudioCooling && player.chargeCooldown <= 0 && player.chargeAmmo > 0) {
      audio.charge.playRecharged('player-charge');
    }
    this.chargeAudioCooling = player.chargeCooldown > 0;
  }

  private detectorAudioStateOf(key: TankKey): { phase: DetectorPhase; contactCount: number; lastScanAt: number; locked: boolean } {
    let state = this.detectorAudioState[key];
    if (!state) {
      state = { phase: 'ready', contactCount: 0, lastScanAt: -10, locked: false };
      this.detectorAudioState[key] = state;
    }
    return state;
  }

  /** 重置探测器音效跟踪（重开 / 换装 / 读档后） */
  private resetDetectorAudioTracking(): void {
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const state = this.detectorAudioStateOf(key);
      state.phase = 'ready';
      state.contactCount = 0;
      state.lastScanAt = -10;
      state.locked = false;
    }
  }

  /** 敌方探测器音效按距离衰减；玩家自身固定清晰 */
  private detectorAudioGain(key: TankKey): number {
    const unit = this.sim.findUnit(key);
    if (!unit) return 0.2;
    if (unit.isPlayer) return 0.9;
    const dist = Math.hypot(this.sim.playerSim.x - unit.sim.x, this.sim.playerSim.y - unit.sim.y);
    return clamp(0.48 - dist * 0.0038, 0.08, 0.42);
  }

  /** 探测器音效：phase 沿 / 接触数 / 扫描节拍 / 蓄力锁定沿 */
  private updateDetectorAudio(): void {
    if (!this.audio || !this.audioUnlocked || !this.soundEnabled || this.paused || !this.sim.player.alive) return;
    const audio = this.audio.detector;
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const tank = this.unitOf(key).tank;
      const det = tank.detector;
      const state = this.detectorAudioStateOf(key);
      if (!tank.alive || !det || !isDetectorOperational(det.state) || !det.frame) {
        state.phase = 'ready';
        state.contactCount = 0;
        state.locked = false;
        continue;
      }
      const frame = det.frame;
      const gain = this.detectorAudioGain(key);
      if (frame.phase !== state.phase) {
        if (state.phase === 'ready' && frame.phase === 'active') {
          audio.playStart(det.kind, gain);
          state.lastScanAt = this.sim.simTime;
        } else if (state.phase === 'active' && frame.phase !== 'active') {
          audio.playStop(det.kind, gain);
        } else if (state.phase === 'cooldown' && frame.phase === 'ready') {
          audio.playReady(gain * 0.7);
        }
        state.phase = frame.phase;
      }
      if (frame.phase === 'active') {
        const interval = det.kind === 'infrared' ? 0.55 : 0.8;
        if (this.sim.simTime - state.lastScanAt >= interval) {
          audio.playScan(det.kind, gain * 0.42);
          state.lastScanAt = this.sim.simTime;
        }
        if (frame.contacts.length > state.contactCount) {
          audio.playContact(det.kind, gain * 0.82);
        }
      }
      state.contactCount = frame.contacts.length;
      const locked = tank.chargeLock !== null;
      if (locked && !state.locked) audio.playLock(gain * 0.75);
      state.locked = locked;
    }
  }

  /* ───────────────────────── 主循环 ───────────────────────── */

  private readonly tick = (now: number): void => {
    if (!this.active) return;
    try {
      this.tickFrame(now);
    } catch (error) {
      // 单帧异常（如某个浏览器专属绘制/音频 API 失败）不应终止整场战斗循环，
      // 否则贴图会永久停在最后一帧；记录一次后继续尝试下一帧。
      if (!this.tickErrorLogged) {
        this.tickErrorLogged = true;
        console.error('[GameApp] 战斗循环异常，已跳过本帧以保持画面响应', error);
      }
    }
    if (this.active) this.rafId = requestAnimationFrame(this.tick);
  };

  private readonly tickFrame = (now: number): void => {
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(rawDt, 0, 0.05);
    if (rawDt > 1e-4) this.fps = this.fps * 0.92 + (1 / rawDt) * 0.08;
    // 帧率不足时自动降低渲染分辨率（画布尺寸由 ResizeObserver 维护，不再每帧读取布局）
    this.adaptRenderQuality(dt);

    const intent = this.touchIntent ?? resolveChassisIntent(this.pressed, this.bindings, this.controlSettings.hullMode);
    this.lastIntent = intent;
    const fireHeld = this.mouseDown || this.touchFireHeld || this.pressed.has(this.bindings.fire);
    // 蓄力键：右键（鼠标）/ C（键盘）/ 触屏蓄力键，与普通开火键相互独立
    const chargeHeld = this.chargeHeld || this.touchChargeHeld || this.pressed.has('KeyC');
    // 探测器键统一走操控方案绑定（默认 F，可在操控展示台改键）；留空表示未绑定
    const detectorKey = this.bindings.detector;
    const detectorHeld = (detectorKey !== '' && this.pressed.has(detectorKey)) || this.touchDetectorHeld;
    // 探测视野键（默认 V）：按一下打开 / 再按一下关闭；无探测器或阵亡时自动关闭
    const detectorVisionKey = this.bindings.detectorVision;
    const detectorVisionHeld = detectorVisionKey !== '' && this.pressed.has(detectorVisionKey);
    const touchVisionRequested = this.touchVisionRequested;
    this.touchVisionRequested = false;
    const detectorVisionWasOpen = this.detectorVisionOpen;
    if (((detectorVisionHeld && !this.detectorVisionKeyHeld) || touchVisionRequested) && !this.paused) {
      if (this.sim.player.alive && this.sim.player.detector) {
        this.detectorVisionOpen = !this.detectorVisionOpen;
      }
    }
    this.detectorVisionKeyHeld = detectorVisionHeld;
    if (
      !this.sim.player.alive ||
      !this.sim.player.detector ||
      !isDetectorOperational(this.sim.player.detector.state)
    ) {
      this.detectorVisionOpen = false;
    }
    if (this.detectorVisionOpen !== detectorVisionWasOpen && this.sim.player.detector) {
      if (this.audio && this.audioUnlocked && this.soundEnabled) {
        if (this.detectorVisionOpen) this.audio.detector.playVisionEnter(0.8);
        else this.audio.detector.playVisionExit(0.6);
      }
    }

    if (!this.paused) {
      // 触屏炮塔转向：按住双箭头键时维护一个相对瞄准角，再用远点驱动炮塔方向机
      if (this.touchTurretTurn !== 0 && this.sim.player.alive) {
        if (this.touchTurretAimAngle === null) {
          this.touchTurretAimAngle = this.sim.playerSim.turrets[0]?.angle ?? this.sim.playerSim.hullAngle;
        }
        this.touchTurretAimAngle +=
          this.touchTurretTurn * TOUCH_TURRET_TURN_SPEED * this.controlSettings.sensitivity.turretTurn * dt;
        this.touchTurretAimActive = true;
      }
      this.refreshMouseWorld();
      let mouseAim = this.pointerInside ? { x: this.mouseWorld.x, y: this.mouseWorld.y } : null;
      if (this.touchTurretAimActive && this.touchTurretAimAngle !== null) {
        const ps = this.sim.playerSim;
        const reach = 12;
        mouseAim = {
          x: ps.x + Math.cos(this.touchTurretAimAngle) * reach,
          y: ps.y + Math.sin(this.touchTurretAimAngle) * reach,
        };
      }
      if (this.online) {
        this.online.tick(dt, {
          intent,
          mouseAim,
          fireHeld,
          chargeHeld,
          detectorHeld,
        });
      } else {
        this.sim.step({
          dt,
          chassisIntent: intent,
          mouseAim,
          fireHeld,
          chargeHeld,
          enemyFire: this.enemyFireCheck.checked,
          detectorHeld,
        });
        this.handleEvents(this.sim.drainEvents());
        this.stepEffects(dt);
      }
    }
    // 玩家车库耗尽后进入观战，继续观看剩余的友军 / 敌方 AI 对战
    this.maybeEnterSpectator();
    // 镜头与视角缩放（暂停时也允许平滑缩放 / 回到默认视野）
    this.updateCamera(dt, intent, fireHeld, detectorHeld);
    // 视角逐档旋转后重新换算鼠标世界坐标，保证准星始终贴住鼠标并随地图一起旋转
    this.refreshMouseWorld();

    this.updateAudio(fireHeld);
    this.updateDetectorAudio();
    this.render();
    this.markFirstFrame();
    // 雷达小地图独立于暂停状态持续推进，保证扫描动画持续运行
    this.updateMinimap(dt);

    this.uiAccum += dt;
    if (this.uiAccum >= 0.25) {
      this.uiAccum = 0;
      this.syncTouchDetectorUi();
      // 调试读数面板默认隐藏：不可见时跳过整段长文本构建，省下每帧 GC 压力
      if (this.readoutEl.offsetParent !== null) this.updateReadout();
    }
  };

  /** 帧率过低时逐档降低渲染倍率（最低 0.75×），恢复流畅后逐档回到 1× */
  private adaptRenderQuality(dt: number): void {
    this.qualityCooldown -= dt;
    if (this.qualityCooldown > 0) return;
    this.qualityCooldown = 2;
    if (this.fps < 48 && this.renderQuality > 0.75) {
      this.renderQuality = Math.max(0.75, this.renderQuality - 0.125);
      this.resizeCanvas(true);
    } else if (this.fps > 57 && this.renderQuality < 1) {
      this.renderQuality = Math.min(1, this.renderQuality + 0.125);
      this.resizeCanvas(true);
    }
  }

  private resizeCanvas(force = false): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    const handleTouch = (): boolean =>
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
      navigator.maxTouchPoints > 0;
    // 移动设备像素密度虽高，但 GPU 填充率有限：上限压到 1.75，兼顾清晰度与帧率
    const dprCap = handleTouch() ? 1.75 : 2;
    const baseDpr = Math.min(dprCap, Math.max(1, window.devicePixelRatio || 1));
    const dpr = Math.max(0.75, baseDpr * this.renderQuality);
    if (!force && w === this.viewW && h === this.viewH && Math.abs(dpr - this.dpr) < 1e-3) return;
    this.dpr = dpr;
    this.viewW = w;
    this.viewH = h;
    const bw = Math.round(w * this.dpr);
    const bh = Math.round(h * this.dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
    // 小地图与大地图同步（视野尺寸随缩放变化）
    this.syncMinimapViewport();
  }

  /**
   * 预渲染高频战斗动画精灵：坦克底盘 / 基地 / 爆炸序列在加载阶段一次性烘焙，
   * 交火时只做 drawImage，避免每帧重复执行数百条 Canvas 路径。
   */
  private prewarmBattleSprites(): void {
    const wheelFrames = 12;
    for (const unit of this.sim.units) {
      const tank = unit.tank;
      // 探测器直接烘进车体贴图：随车体固定，不再出现“探测器单独飞出/随瞄准线摆动”
      const detectorKinds: Array<'' | DetectorKind> = tank.detector ? ['', tank.detector.kind] : [''];
      for (const detectorKind of detectorKinds) {
        const key = this.chassisSpriteKey(tank, detectorKind);
        if (this.chassisSpriteCache.has(`${key}|0`)) continue;
        for (let frame = 0; frame < wheelFrames; frame += 1) {
          const sprite = renderChassisCanvas(tank.model.id, {
            pixelSize: CHASSIS_MASTER_SIZE * 2,
            armorLevel: tank.armorLevel,
            coreSpec: tank.blueprint.coreSpec,
            mountType: tank.blueprint.mountType,
            wheelRotation: (frame / wheelFrames) * Math.PI * 2,
            includePlatform: false,
          });
          if (detectorKind) {
            const spriteCtx = sprite.getContext('2d');
            if (spriteCtx) {
              paintDetectorOnPlatform(spriteCtx, tank.model.id, detectorKind, {
                centerX: CHASSIS_MASTER_SIZE,
                centerY: CHASSIS_MASTER_SIZE,
                scale: 2,
                rotation: 0,
                platformRotation: 0,
                glow: 0.8,
              });
            }
          }
          this.chassisSpriteCache.set(`${key}|${frame}`, sprite);
        }
      }
      const platformKey = `${tank.model.id}|${tank.blueprint.mountType ?? 'universal'}`;
      if (!this.platformSpriteCache.has(platformKey)) {
        this.platformSpriteCache.set(
          platformKey,
          renderTurretPlatformCanvas(tank.model.id, {
            pixelSize: CHASSIS_MASTER_SIZE * 2,
            mountType: tank.blueprint.mountType,
            platformRotation: 0,
          }),
        );
      }
    }

    for (const side of BASE_SIDES) {
      for (let level = 0; level <= 4; level += 1) {
        this.baseDeckSpriteCache.set(
          `${side}|${level}`,
          renderBaseCanvas(side, {
            pixelSize: BASE_ART_MASTER_SIZE * 2,
            layer: 'deck',
            damageLevel: level as 0 | 1 | 2 | 3 | 4,
            glowPulse: 0.5,
          }),
        );
        if (level < 4) {
          this.baseTurretSpriteCache.set(
            `${side}|${level}`,
            renderBaseCanvas(side, {
              pixelSize: BASE_ART_MASTER_SIZE * 2,
              layer: 'turret',
              damageLevel: level as 0 | 1 | 2 | 3 | 4,
              shadow: false,
            }),
          );
        }
      }
    }

    for (const side of ['player', 'enemy'] as const) {
      for (let frame = 0; frame < EXPLOSION_ART_TOTAL_FRAMES; frame += 1) {
        this.explosionSpriteCache.set(
          `${side}|${frame}`,
          renderExplosionCanvas({ frame, side, pixelSize: 256 }),
        );
      }
    }
  }

  private chassisSpriteKey(tank: TankRuntime, detectorKind = ''): string {
    return [
      tank.model.id,
      tank.armorLevel,
      tank.blueprint.coreSpec ?? 0,
      tank.blueprint.mountType ?? 'universal',
      tank.cellsPerMaster.toFixed(4),
      detectorKind,
    ].join('|');
  }

  private wheelFrameIndex(rotation: number): number {
    const tau = Math.PI * 2;
    const normalized = ((rotation % tau) + tau) % tau;
    return Math.min(11, Math.floor((normalized / tau) * 12));
  }

  /** 小地图视野与大地图同步：随滚轮缩放一起变化 */
  private syncMinimapViewport(): void {
    this.minimap.setViewport(this.viewW / (CELL * this.zoom), this.viewH / (CELL * this.zoom));
  }

  /** 开始一段平滑缩放动画：距离越远时长越长，起步 / 收尾由缓动曲线放缓 */
  private startZoomAnimation(to: number): void {
    const from = this.zoom;
    if (Math.abs(to - from) < 1e-6) {
      this.zoom = to;
      this.zoomAnimTo = to;
      this.zoomAnimating = false;
      return;
    }
    const distance = Math.abs(Math.log(to / from));
    const perStepLog = Math.max(1e-6, Math.log(CAMERA_WHEEL_STEP));
    this.zoomAnimFrom = from;
    this.zoomAnimTo = to;
    this.zoomAnimElapsed = 0;
    const zoomSensitivity = Math.max(0.3, this.controlSettings.sensitivity.zoomSpeed);
    this.zoomAnimDuration = Math.min(
      ZOOM_ANIM_MAX_TIME,
      (ZOOM_ANIM_BASE_TIME + ZOOM_ANIM_PER_STEP_TIME * (distance / perStepLog)) / zoomSensitivity,
    );
    this.zoomAnimating = true;
  }

  /** 立即停止缩放动画（切图 / 重置 / 阵亡运镜时调用） */
  private stopZoomAnimation(): void {
    this.zoomAnimating = false;
    this.zoomAnimFrom = this.zoom;
    this.zoomAnimTo = this.targetZoom;
    this.zoomAnimElapsed = 0;
    this.zoomAnimDuration = 0;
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
    if (this.spectatorActive) this.respawnCam = null;
    // 阵亡瞬间启动直升机运镜；运镜期间相机完全由轨迹驱动，不跑普通跟随 / 缩放逻辑
    if (!this.spectatorActive && this.playerWasAlive && playerDead) this.beginRespawnCamera();
    this.playerWasAlive = this.sim.player.alive;
    if (this.respawnCam) {
      this.stepRespawnCamera(dt);
      return;
    }
    // 读秒阶段（运镜结束后）：焦点稳定在基地停机坪；复活后焦点自然回到坦克
    const focus = this.spectatorActive
      ? this.spectatorFocus()
      : playerDead
        ? this.sim.baseBattle.getSpawn('player')
        : ps;
    this.zoomHold = Math.max(0, this.zoomHold - dt);
    const defaultZoom = this.defaultCameraZoom();
    const busy =
      intent.drive !== 0 ||
      intent.turn !== 0 ||
      fireHeld ||
      this.chargeHeld ||
      this.touchChargeHeld ||
      this.touchTurretTurn !== 0 ||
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
    } else if (this.targetZoom > defaultZoom + 1e-4) {
      // 只有放大超过默认视野时才自动回正；主动缩小看更远视野不回弹
      this.zoomIdle += dt;
      if (this.zoomIdle >= CAMERA_AUTO_RETURN_DELAY) {
        this.zoomAutoReturn = true;
        this.targetZoom = defaultZoom;
      }
    }

    this.targetZoom = clamp(this.targetZoom, CAMERA_MIN_ZOOM, CAMERA_MAX_ZOOM);
    // 目标变了就重新起一段平滑动画；整体速度放慢，起步 / 收尾由缓动曲线压慢
    if (
      Math.abs(this.targetZoom - this.zoomAnimTo) > 1e-6 ||
      (!this.zoomAnimating && Math.abs(this.targetZoom - this.zoom) > 1e-6)
    ) {
      this.startZoomAnimation(this.targetZoom);
    }
    if (this.zoomAnimating) {
      this.zoomAnimElapsed += dt;
      const t = clamp(this.zoomAnimElapsed / Math.max(1e-6, this.zoomAnimDuration), 0, 1);
      const eased = smoothZoomEase(t);
      this.zoom = this.zoomAnimFrom * Math.pow(this.zoomAnimTo / this.zoomAnimFrom, eased);
      if (t >= 1) {
        this.zoom = this.zoomAnimTo;
        this.zoomAnimating = false;
      }
    }
    if (this.zoomAutoReturn && this.zoom <= defaultZoom + 0.0015) {
      this.zoom = defaultZoom;
      this.zoomAutoReturn = false;
    }
    // 小地图与大地图共用同一缩放倍率
    this.syncMinimapViewport();

    const viewCellsW = this.viewW / (CELL * this.zoom);
    const viewCellsH = this.viewH / (CELL * this.zoom);
    // 视野中心始终锁定玩家：缩放 / 平移都以坦克为原点，不因地图边界产生偏移
    this.cam.x = focus.x - viewCellsW / 2;
    this.cam.y = focus.y - viewCellsH / 2;

    // 视角方向：世界层旋转，让玩家车头始终指向屏幕上方；按 5° 档位逐档追赶，制造机械顿挫
    if (!playerDead && !this.spectatorActive) {
      const targetViewAngle = this.viewAngleTarget();
      const angleDelta = Math.atan2(
        Math.sin(targetViewAngle - this.viewAngle),
        Math.cos(targetViewAngle - this.viewAngle),
      );
      if (this.touchControls) {
        // 触屏端单独走「平滑限速跟随」：不做 5° 瞬间跳档，速度受玩家灵敏度设置控制
        if (Math.abs(angleDelta) <= 1e-4) {
          this.viewAngle = targetViewAngle;
        } else {
          const maxStep =
            TOUCH_VIEW_ANGLE_SPEED * this.controlSettings.sensitivity.cameraFollow * dt;
          const follow = 1 - Math.exp(-dt * 9);
          const wanted = angleDelta * follow;
          this.viewAngle += Math.min(Math.max(wanted, -maxStep), maxStep);
        }
      } else {
        this.viewAngleHold = Math.max(0, this.viewAngleHold - dt);
        if (Math.abs(angleDelta) <= 1e-4) {
          this.viewAngle = targetViewAngle;
          this.viewAngleHold = 0;
        } else if (this.viewAngleHold <= 0) {
          const step =
            Math.sign(angleDelta) *
            Math.min(Math.abs(angleDelta), VIEW_ANGLE_STEP * this.controlSettings.sensitivity.cameraFollow);
          this.viewAngle += step;
          this.viewAngleHold = VIEW_ANGLE_HOLD;
        }
      }
    }
  }

  /** 车头朝上对应的目标视角角 */
  private viewAngleTarget(): number {
    return -Math.PI / 2 - this.sim.playerSim.hullAngle;
  }

  /** 根据当前镜头旋转 / 缩放刷新鼠标指向的世界格坐标 */
  private refreshMouseWorld(): void {
    const cellPx = CELL * this.zoom;
    const camCenterX = this.cam.x + this.viewW / (2 * cellPx);
    const camCenterY = this.cam.y + this.viewH / (2 * cellPx);
    const screenDx = this.mouseCss.x - this.viewW / 2;
    const screenDy = this.mouseCss.y - this.viewH / 2;
    const cos = Math.cos(-this.viewAngle);
    const sin = Math.sin(-this.viewAngle);
    this.mouseWorld.x = camCenterX + (screenDx * cos - screenDy * sin) / cellPx;
    this.mouseWorld.y = camCenterY + (screenDx * sin + screenDy * cos) / cellPx;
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
    this.stopZoomAnimation();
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
    this.cam.x = focus.x - viewCellsW / 2;
    this.cam.y = focus.y - viewCellsH / 2;
    // 立即对齐玩家朝向：车头朝屏幕上方
    this.viewAngle = this.viewAngleTarget();
    this.viewAngleHold = 0;
  }

  /* ───────────────────────── 事件 → 视觉/音频反馈 ───────────────────────── */

  private handleEvents(events: SimEvent[]): void {
    for (const ev of events) {
      // 第一次开火（玩家 / 敌方 / 基地炮塔）才算交火，战斗音乐从这时开始播
      if (ev.type === 'shot' || ev.type === 'chargeRelease' || ev.type === 'baseShot') {
        this.markBattleEngaged();
      }
      switch (ev.type) {
        case 'shot':
          this.sparks.push({ x: ev.x, y: ev.y, age: 0, life: 0.09, color: '#fef08a', size: 5 });
          this.spawnConvergeFx(ev.owner, ev.slotIndex);
          break;
        case 'chargeRelease': {
          const ownerTank = this.unitOf(ev.owner).tank;
          const ownerTurret = ownerTank.turrets.find((t) => t.slotIndex === ev.slotIndex);
          const spec = getTurretChargeSpec(ev.weaponId);
          if (spec) {
            // 蓄力齐射：每座炮塔的炮口都由 chargeArt 绘制独立弹种爆闪（无音频）
            this.chargeBursts.push({
              x: ev.x,
              y: ev.y,
              angle: this.sim.weaponFiringAngle(ev.owner, ev.slotIndex),
              scale: ownerTurret?.sizeScale ?? 1,
              shots: ev.shots,
              visual: spec.visual,
              accent: weaponAccentColor(ev.weaponId),
              seed: ev.slotIndex * 31 + ev.shots + (this.sideOf(ev.owner) === 'player' ? 0 : 17),
              age: 0,
              life: CHARGE_ART_MODEL.releaseLife + Math.min(0.18, ev.shots * 0.005),
            });
          }
          if (this.sideOf(ev.owner) === 'player') {
            // 齐射释放：保留轻量金色火星与短促镜头冲击（真实炮口火光由 chargeArt 负责）
            this.sparks.push({ x: ev.x, y: ev.y, age: 0, life: 0.16, color: '#fbbf24', size: 9 });
            this.addCamShake(0.06 + Math.min(0.1, ev.shots * 0.015), 0.16);
            if (this.audio && this.audioUnlocked && this.soundEnabled) {
              this.audio.charge.playRelease('player-charge', ev.weaponId, ev.shots, 0.9);
            }
          }
          break;
        }
        case 'chargeStart':
        case 'chargeReady':
          break;
        case 'reloadStart':
          if (ev.owner === 'player') {
            this.reloadCueStages.delete(ev.slotIndex);
            // 换弹开始：鼠标处换弹转圈的入场顿挫 + 极轻镜头震动（远小于开炮后坐）
            this.reloadStartFx = { slotIndex: ev.slotIndex, age: 0, life: RELOAD_FEEDBACK.startPopLife };
            this.addCamShake(RELOAD_FEEDBACK.startShake, RELOAD_FEEDBACK.startShakeLife);
            // 炮塔位置冒出一小股枪烟（纯程序化美术，无音频）
            this.spawnReloadSmoke(ev.slotIndex, 0.7);
            if (this.audio && this.audioUnlocked && this.soundEnabled) {
              const turret = this.sim.player.turrets.find((t) => t.slotIndex === ev.slotIndex);
              // 用实战生效的换弹时长 / 弹匣容量驱动现有炮塔换弹长音：
              // 副武器协同惩罚、星阶加速会改变实际 reloadTime，音效必须与 reloadLeft 同拍，
              // 才能让开闩、推弹、闭锁声与画面同步。
              this.audio.turret.triggerReload(
                this.voiceKey(ev.slotIndex),
                turret?.turretSpec
                  ? {
                      ...turret.turretSpec,
                      reloadTime: ev.reloadTime,
                      ...(turret.weapon
                        ? { magazineSize: turret.weapon.magazineSize, fireInterval: turret.weapon.fireInterval }
                        : {}),
                    }
                  : ev.reloadTime,
              );
            }
          }
          break;
        case 'reloadEnd':
          if (ev.owner === 'player') {
            this.reloadCueStages.delete(ev.slotIndex);
            // 换弹完成：上膛小顿挫（鼠标处扩散环 + 更轻的一次镜头回弹）
            this.reloadDoneFx = { age: 0, life: RELOAD_FEEDBACK.donePopLife };
            this.addCamShake(RELOAD_FEEDBACK.endShake, RELOAD_FEEDBACK.endShakeLife);
            // 炮塔位置少量上膛火花 + 余烟（纯程序化美术，无音频）
            const reloadPivot = turretPivotWorld(this.sim.player, this.sim.playerSim, ev.slotIndex);
            for (let i = 0; i < 4; i += 1) {
              const a = -Math.PI / 2 + (i - 1.5) * 0.8;
              const d = 0.18 + Math.random() * 0.35;
              this.sparks.push({
                x: reloadPivot.x + Math.cos(a) * d,
                y: reloadPivot.y + Math.sin(a) * d,
                age: 0,
                life: 0.16 + Math.random() * 0.12,
                color: i % 2 === 0 ? '#fef3c7' : '#fbbf24',
                size: 2 + Math.random() * 2,
              });
            }
            this.spawnReloadSmoke(ev.slotIndex, 0.5);
            // 与闭锁闪光同步的轻量闭锁落座提示音（复用现有炮塔音频链与金属音色）
            if (this.audio && this.audioUnlocked && this.soundEnabled) {
              this.audio.turret.triggerReloadCue(this.voiceKey(ev.slotIndex), 'lock');
            }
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
          if (ev.byPlayer) {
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
          const attackerSim = this.sideOf(ev.target) === 'enemy' ? this.sim.playerSim : this.sim.enemySim;
          const incomingAngle = Math.atan2(ev.y - attackerSim.y, ev.x - attackerSim.x);
          this.spawnHitFeedback(hitImpactKindFor(ev.penetrated, ev.blocked), ev.x, ev.y, incomingAngle, ev.target, penetrated);
          if (ev.byPlayer) {
            // 仅玩家自己的炮弹命中敌方坦克时，准星才弹出命中标记（队友 AI 不触发）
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
              this.sideOf(ev.target) === 'player' ? 0.92 : 0.8,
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
            side: this.sideOf(ev.owner),
          });
          this.scorches.push({ x: ev.x, y: ev.y, radius: ev.radius, age: 0, life: 9 });
          this.addCamShake(HIT_FEEDBACK.shakeExplode * (this.sideOf(ev.owner) === 'player' ? 1 : 0.72));
          if (this.sideOf(ev.owner) === 'player') {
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
            text: this.sideOf(ev.owner) === 'player' ? '玩家核心殉爆!' : '敌方核心殉爆!',
            color: this.sideOf(ev.owner) === 'player' ? '#fb7185' : '#34d399',
            age: 0,
            life: 1.4,
            big: true,
          });
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.tankCombat.playExplosion(
              { coreEnergy: ev.coreEnergy, blastRadius: ev.radius },
              this.sideOf(ev.owner) === 'player' ? 0.98 : 0.92,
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
              this.sideOf(ev.target) === 'player' ? 0.9 : 0.8,
            );
          }
          break;
        case 'hitDetector': {
          const dmg = Math.round(ev.damage);
          // 受击爆点贴图；玩家打敌方探测器时准星弹出命中标记
          const detImpactKind = hitImpactKindFor(ev.penetrated, ev.blocked);
          const detAttackerSim = this.sideOf(ev.target) === 'enemy' ? this.sim.playerSim : this.sim.enemySim;
          this.hitImpacts.push({
            kind: detImpactKind,
            x: ev.x,
            y: ev.y,
            rotation: Math.atan2(ev.y - detAttackerSim.y, ev.x - detAttackerSim.x),
            age: 0,
            life: hitImpactLife(detImpactKind),
          });
          if (ev.byPlayer) {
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
              this.sideOf(ev.target) === 'player' ? 0.5 : 0.42,
            );
            this.audio.detector.playHit(this.detectorAudioGain(ev.target) * 0.7);
          }
          break;
        }
        case 'detectorDestroyed': {
          const color = ev.kind === 'infrared' ? '#fbbf24' : '#22d3ee';
          // 正式击毁爆闪（确定性碎片 / 冲击环 / 烟尘，美术：src/detectorArt）
          this.detectorBursts.push({
            x: ev.x,
            y: ev.y,
            kind: ev.kind,
            seed: ev.x * 13.7 + ev.y * 7.3 + this.sim.simTime * 11.1,
            age: 0,
            life: 0.72,
          });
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
            text: this.sideOf(ev.target) === 'player' ? '我方探测器被击毁!' : '敌方探测器被击毁!',
            color: '#fbbf24',
            age: 0,
            life: 1.3,
            big: true,
          });
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.detector.playDestroyed(ev.kind, this.detectorAudioGain(ev.target));
          }
          break;
        }
        case 'garageChoiceRequired': {
          // 玩家阵亡后暂停战场，交给页面弹出「选择下一台车库坦克」界面。
          this.paused = true;
          const choose = (index: number): void => {
            this.sim.choosePlayerGarageTank(index);
            this.paused = false;
          };
          if (this.onGarageRespawnSelect) {
            this.onGarageRespawnSelect({ available: ev.available, total: ev.total }, choose);
          } else {
            choose(0);
          }
          break;
        }
        case 'respawn': {
          // 复活 / 车库补车：只有本人播放停机坪复活序列；
          // 联机对手与人机 AI 一律只在右上角显示提醒卡 + 音效，不绘制复活序列。
          const garageDeploy = ev.garageIndex !== undefined;
          const selfRespawn = ev.owner === 'player';
          const isAllyRespawn = !selfRespawn && this.sideOf(ev.owner) === 'player';
          const noticeOnly = !selfRespawn;
          if (selfRespawn) {
            this.spawnSequences.push({
              kind: 'respawn',
              side: this.sideOf(ev.owner),
              x: ev.x,
              y: ev.y,
              age: 0,
              life: SPAWN_FEEDBACK.respawnSequenceLife,
            });
            this.spawnBanner = { kind: 'respawn', age: 0, life: SPAWN_FEEDBACK.respawnBannerLife };
            if (garageDeploy) {
              this.blueprint = this.sim.player.blueprint;
              this.setupTurretVoices();
            }
          }
          if (noticeOnly) {
            const noticeLabel = isAllyRespawn ? '队友' : '对手';
            const title = garageDeploy
              ? `${noticeLabel}车库补车 ${(ev.garageIndex ?? 0) + 1}/${ev.garageTotal ?? 6}`
              : `${noticeLabel}已复活`;
            const detail = garageDeploy
              ? ev.blueprintName ?? '车库补车完成'
              : isAllyRespawn
                ? '友方补给完成 · 重新进入战场'
                : '敌方信号恢复 · 重新进入战场';
            if (this.battleNotices.length >= 3) this.battleNotices.shift();
            this.battleNotices.push({
              kind: isAllyRespawn ? 'ally' : 'enemy',
              title,
              detail,
              age: 0,
              life: BATTLE_NOTICE_ART.life,
              seed: ev.x * 17 + ev.y * 31,
            });
            this.playBattleNoticeAudio(isAllyRespawn ? 'ally' : 'enemy');
          } else {
            this.floats.push({
              x: ev.x,
              y: ev.y - 1.5,
              text: garageDeploy
                ? `车库补车 ${(ev.garageIndex ?? 0) + 1}/${ev.garageTotal ?? 6} · ${ev.blueprintName ?? ''}`
                : '玩家已重生',
              color: garageDeploy ? '#7dd3fc' : '#34d399',
              age: 0,
              life: garageDeploy ? 1.8 : 1.1,
              big: false,
            });
          }
          break;
        }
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
        case 'starSpawn':
          // 远端星位刷星不弹屏；星本体在世界层绘制。音效按与玩家的距离衰减，并做 0.2s 节流。
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            if (this.sim.simTime - this.lastStarSpawnCueAt > 0.2) {
              const distance = Math.hypot(ev.x - this.sim.playerSim.x, ev.y - this.sim.playerSim.y);
              const gain = clamp(0.4 - distance * 0.0022, 0.1, 0.36);
              this.audio.star.playSpawn(gain);
              this.lastStarSpawnCueAt = this.sim.simTime;
            }
          }
          break;
        case 'starExpire':
          break;
        case 'starPickup': {
          const mine = this.sideOf(ev.owner) === 'player';
          this.starBursts.push({ x: ev.x, y: ev.y, age: 0, life: 0.55, seed: ev.level + (mine ? 0 : 2) });
          if (!ev.overflow) this.pushStarAscension(ev.owner, ev.level, false);
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            const gain = mine ? 0.82 : 0.56;
            if (ev.overflow) this.audio.star.playOverflow(mine ? 0.74 : 0.5);
            else this.audio.star.playPickup(ev.level, gain);
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.1,
            text: ev.overflow ? '★ 星辉溢出' : `★ 升星 ${ev.level}`,
            color: mine ? '#fde047' : '#fda4af',
            age: 0,
            life: 1.5,
            big: true,
          });
          for (let i = 0; i < 10; i += 1) {
            const a = (i / 10) * Math.PI * 2;
            this.sparks.push({
              x: ev.x + Math.cos(a) * 0.4,
              y: ev.y + Math.sin(a) * 0.4,
              age: 0,
              life: 0.35 + (i % 3) * 0.08,
              color: i % 2 === 0 ? '#fde047' : '#fbbf24',
              size: 4 + (i % 2) * 2,
            });
          }
          break;
        }
        case 'starDrop': {
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.star.playDrop(ev.stars, this.sideOf(ev.owner) === 'player' ? 0.54 : 0.42);
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.4,
            text: `★ 掉落 ${ev.stars} 星（已消散）`,
            color: '#94a3b8',
            age: 0,
            life: 1.4,
            big: true,
          });
          for (let i = 0; i < 12; i += 1) {
            const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4;
            const d = 0.5 + Math.random() * 1.2;
            this.sparks.push({
              x: ev.x + Math.cos(a) * d,
              y: ev.y + Math.sin(a) * d,
              age: 0,
              life: 0.45 + Math.random() * 0.35,
              color: i % 3 === 0 ? '#fde047' : '#64748b',
              size: 4 + Math.random() * 3,
            });
          }
          break;
        }
        case 'starOverdrive':
          this.pushStarAscension(ev.owner, 3, true);
          if (this.audio && this.audioUnlocked && this.soundEnabled) {
            this.audio.star.playOverdrive(this.sideOf(ev.owner) === 'player' ? 0.84 : 0.6);
          }
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.2,
            text: `★ 星辉超载 ${Math.round(ev.duration)}s`,
            color: this.sideOf(ev.owner) === 'player' ? '#fde047' : '#fda4af',
            age: 0,
            life: 1.6,
            big: true,
          });
          break;
        case 'starTransfer':
          this.pushStarAscension(ev.to, ev.level, false);
          if (this.audio && this.audioUnlocked && this.soundEnabled) this.audio.star.playPickup(ev.level, 0.58);
          this.floats.push({
            x: ev.x,
            y: ev.y - 1.2,
            text: `★ 队友转移 +${ev.level}`,
            color: '#a7f3d0',
            age: 0,
            life: 1.6,
            big: true,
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
              color: this.sideOf(ev.target) === 'player' ? '#fb7185' : '#fbbf24',
              age: 0,
              life: 1.35,
              big: true,
            });
          }
          if (ev.byPlayer) {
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
          // 真实对局结束：上报一次本局结果（主界面生涯数据据此累计并持久化）
          if (!this.battleResultReported) {
            this.battleResultReported = true;
            this.onBattleFinished?.({
              winner: ev.winner === 'player' ? 'player' : ev.winner === 'enemy' ? 'enemy' : null,
              kills: this.sim.stats.kills,
              online: this.onlineMode,
            });
          }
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
          } else if (ev.winner === null && this.audio && this.audioUnlocked && this.soundEnabled) {
            // 平局（双毁 / 超时）：延迟进入 A 小调中性号角，与琥珀终局界面同步
            this.audio.outcome.play('draw', {}, OUTCOME_GAME_MIX.drawGain, OUTCOME_DRAW_DELAY_SEC);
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
      // 只有玩家本人受击才震屏；队友受击不能把本机镜头/准星反馈一起带动
      if (victim === 'player') this.addCamShake(hitShakeAmplitude(penetrated));
      else if (this.sideOf(victim) === 'enemy') this.addCamShake(hitShakeAmplitude(penetrated) * 0.55);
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

  /** 镜头震动：取剩余幅度与新增幅度的较大值，重新开始衰减（life 可选，换弹顿挫使用更短时长） */
  private addCamShake(amp: number, life = HIT_FEEDBACK.shakeLife): void {
    const remaining =
      this.camShake.age < this.camShake.life
        ? this.camShake.amp * (1 - this.camShake.age / this.camShake.life)
        : 0;
    this.camShake = { age: 0, life, amp: Math.max(remaining, amp) };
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
    for (const smoke of this.reloadSmokes) smoke.age += dt;
    this.reloadSmokes = this.reloadSmokes.filter((smoke) => smoke.age < smoke.life);
    for (const burst of this.chargeBursts) burst.age += dt;
    this.chargeBursts = this.chargeBursts.filter((burst) => burst.age < burst.life);
    for (const burst of this.detectorBursts) burst.age += dt;
    this.detectorBursts = this.detectorBursts.filter((burst) => burst.age < burst.life);
    // 换弹进度每 1/4 的极轻棘轮咔哒（与鼠标换弹环 / 武器进度弧同步）
    if (this.audio && this.audioUnlocked && this.soundEnabled && this.sim.player.alive) {
      const audio = this.audio;
      for (const turret of this.sim.player.turrets) {
        if (!turret.weapon) continue;
        const fireState = turret.fireState;
        if (!fireState?.isReloading || turret.reloadLeft <= 0) {
          this.reloadCueStages.delete(turret.slotIndex);
          continue;
        }
        const stage = Math.min(3, Math.floor(fireState.reloadProgress * 4));
        const prev = this.reloadCueStages.get(turret.slotIndex) ?? 0;
        if (stage > prev) {
          this.reloadCueStages.set(turret.slotIndex, stage);
          audio.turret.triggerReloadCue(this.voiceKey(turret.slotIndex), 'tick');
        }
      }
    }
    for (const burst of this.starBursts) burst.age += dt;
    this.starBursts = this.starBursts.filter((burst) => burst.age < burst.life);
    for (const asc of this.starAscensions) asc.age += dt;
    this.starAscensions = this.starAscensions.filter((asc) => asc.age < asc.life);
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
    for (const notice of this.battleNotices) notice.age += dt;
    this.battleNotices = this.battleNotices.filter((notice) => notice.age < notice.life);
    for (const unit of this.sim.units) {
      const remain = this.tankHitFlash[unit.key] ?? 0;
      if (remain > 0) this.tankHitFlash[unit.key] = Math.max(0, remain - dt);
    }
    if (this.damageVignette > 0) this.damageVignette = Math.max(0, this.damageVignette - dt);
    if (this.camShake.age < this.camShake.life) this.camShake.age += dt;
    if (this.reloadStartFx.age < this.reloadStartFx.life) this.reloadStartFx.age += dt;
    if (this.reloadDoneFx.age < this.reloadDoneFx.life) this.reloadDoneFx.age += dt;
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
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const tank = this.unitOf(key).tank;
      const sim = this.unitOf(key).sim;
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
    const tank = this.unitOf(key).tank;
    const sim = this.unitOf(key).sim;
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

    // 镜头中心与旋转：世界层围绕屏幕中心旋转，使玩家车头始终指向屏幕上方（固定前方）
    const camX = this.cam.x;
    const camY = this.cam.y;
    const cellPx = CELL * this.zoom;
    const camCenterX = camX + viewW / (2 * cellPx);
    const camCenterY = camY + viewH / (2 * cellPx);
    // 旋转视野在世界空间的轴对齐包围盒：只绘制这部分底图，避免整图重绘
    const halfViewW = viewW / (2 * cellPx);
    const halfViewH = viewH / (2 * cellPx);
    const cosAngle = Math.cos(this.viewAngle);
    const sinAngle = Math.sin(this.viewAngle);
    const extentX = Math.abs(cosAngle) * halfViewW + Math.abs(sinAngle) * halfViewH;
    const extentY = Math.abs(sinAngle) * halfViewW + Math.abs(cosAngle) * halfViewH;
    const cropX0 = clamp(camCenterX - extentX, 0, this.map.width);
    const cropY0 = clamp(camCenterY - extentY, 0, this.map.height);
    const cropX1 = clamp(camCenterX + extentX, 0, this.map.width);
    const cropY1 = clamp(camCenterY + extentY, 0, this.map.height);
    // 兜底底色：取主题边界深色，确保即使远景贴图未覆盖到屏幕角落也不会出现纯黑
    ctx.fillStyle = getBiomePalette(this.map.biome).borderColor;
    ctx.fillRect(0, 0, viewW, viewH);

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
    ctx.translate(viewW / 2 + shakeX, viewH / 2 + shakeY);
    ctx.rotate(this.viewAngle);
    // 视角缩放：世界层（墙体 / 基地 / 坦克 / 探测器 / 弹道）统一按 CELL × zoom 绘制，屏幕 HUD 不受影响
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-camCenterX * CELL, -camCenterY * CELL);
    // 战场外围远景：3×3 镜像模糊拼贴按世界坐标 1:1 铺开，中心与地图本体对齐；
    // 底图边缘羽化后自然过渡到失焦远景，走到地图边缘不再看到纯黑屏幕。
    if (this.mapBackdrop) {
      ctx.drawImage(
        this.mapBackdrop,
        -this.map.width * CELL,
        -this.map.height * CELL,
        this.map.width * 3 * CELL,
        this.map.height * 3 * CELL,
      );
    }
    // 地图底图：按旋转视野的包围盒裁剪，随后由世界变换旋转到屏幕
    if (cropX1 > cropX0 && cropY1 > cropY0) {
      const basePx = this.mapBasePxPerCell;
      ctx.drawImage(
        this.mapBase,
        cropX0 * basePx,
        cropY0 * basePx,
        (cropX1 - cropX0) * basePx,
        (cropY1 - cropY0) * basePx,
        cropX0 * CELL,
        cropY0 * CELL,
        (cropX1 - cropX0) * CELL,
        (cropY1 - cropY0) * CELL,
      );
    }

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

    // 玩家专属射击辅助线（仅本机渲染；敌方客户端看不到）
    this.drawPlayerFireGuide(ctx);

    // 地图四角星位刷出的星（世界层，压在坦克与特效之下；美术：src/starArt）
    this.drawStarPickups(ctx);

    // 加入战斗 / 复活地面信标环与阵亡倒计时环（美术：src/spawnArt；压在坦克之下、基地平台之上，保证停机坪读秒环完整可见）
    this.drawSpawnGroundFx(ctx);

    // 基地受击与爆炸顶层美术：环境烟尘 → 阶段跃迁 → 8 帧殉爆 → 炮塔殉爆 → 受击爆点 → 余烬 → 电弧
    paintBaseFxOverlay(ctx, baseFxSnapshot, CELL);

    for (const unit of this.sim.units) this.drawTank(ctx, unit.key);

    // 炮台蓄力：炮口光球 / 压力环 / 汇聚黄铜粒子（世界空间，画在坦克之上）
    this.drawChargeMuzzleAuras(ctx);
    // 蓄力齐射释放：扇形火光 / 冲击环 / 火花 / 枪烟（无音频）
    this.drawChargeBursts(ctx);

    // 换弹时炮塔位置的小股枪烟（程序化美术，无音频）
    this.drawReloadSmokes(ctx);

    // 拾取星后的坦克升星 / 超载演出（世界空间，无音效）
    for (const asc of this.starAscensions) {
      paintStarAscensionFx(ctx, {
        centerX: asc.x * CELL,
        centerY: asc.y * CELL,
        hullHalfLength: asc.hullHalfLength,
        hullHalfWidth: asc.hullHalfWidth,
        progress: asc.age / asc.life,
        level: asc.level,
        time: this.sim.simTime,
        seed: asc.seed,
        overdrive: asc.overdrive,
      });
    }

    // 星被拾取瞬间的金色星芒爆闪（无音效，仅视觉反馈）
    for (const burst of this.starBursts) {
      paintStarPickupBurst(ctx, {
        centerX: burst.x * CELL,
        centerY: burst.y * CELL,
        radiusPx: CELL * 0.9,
        progress: burst.age / burst.life,
        seed: burst.seed,
      });
    }

    // 坦克受击闪白（加色径向闪，画在坦克之上、殉爆序列之下）
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const remain = this.tankHitFlash[key] ?? 0;
      if (remain <= 0) continue;
      const tank = this.unitOf(key).tank;
      const sim = this.unitOf(key).sim;
      paintTankHitFlash(ctx, {
        centerX: sim.x * CELL,
        centerY: sim.y * CELL,
        radiusPx: tank.model.size.length * tank.cellsPerMaster * CELL * 0.82,
        side: this.sideOf(key),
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
      const progress = clamp(e.age / e.life, 0, 1);
      const frameIndex = explosionFrameAt(progress);
      const sprite = this.explosionSpriteCache.get(`${e.side}|${frameIndex}`);
      if (sprite) {
        const spriteSize = 128 * explosionArtScaleForRadius(e.radius, CELL);
        ctx.save();
        ctx.translate(e.x * CELL, e.y * CELL);
        ctx.drawImage(sprite, -spriteSize / 2, -spriteSize / 2, spriteSize, spriteSize);
        ctx.restore();
      } else {
        paintExplosion(ctx, {
          centerX: e.x * CELL,
          centerY: e.y * CELL,
          scale: explosionArtScaleForRadius(e.radius, CELL),
          side: e.side,
          progress,
        });
      }
    }


    // 探测器被击毁：爆闪 / 冲击环 / 碎片 / 火花 / 烟尘
    this.drawDetectorBursts(ctx);
    // 蓄力锁定（探测器接触 → 蓄力自瞄）的基准连线与锁定括弧
    this.drawChargeLockFx(ctx);

    // 飞行弹体（真实弹道贴图 + 曳光尾迹）；蓄力弹按弹种缩放并叠加识别光晕
    const flightScale = recommendedFlightScale(CELL) * 1.35;
    for (const sh of this.sim.shells) {
      const chargeVisual = sh.chargeVisual;
      const scale =
        flightScale * (chargeVisual === 'pellet' ? 0.68 : chargeVisual === 'ap' ? 1.35 : 1);
      if (chargeVisual) {
        paintChargeShellAura(ctx, {
          x: sh.x * CELL,
          y: sh.y * CELL,
          angle: Math.atan2(sh.vy, sh.vx),
          scale,
          time: this.sim.simTime,
          seed: sh.slotIndex * 13.7 + sh.weaponId.length * 7.1,
          accent: weaponAccentColor(sh.weaponId),
          visual: chargeVisual,
        });
      }
      paintProjectileFlight(ctx, sh.weaponId, {
        centerX: sh.x * CELL,
        centerY: sh.y * CELL,
        scale,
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

    // 探测视野：建模视图覆盖层（世界底片 / 墙体线框 / 单位轮廓 / 扫描 / 接触）
    this.drawDetectorVisionWorld(ctx);

    // 阵亡重生倒计时（始终显示）
    this.drawRespawnHints(ctx);

    // 炮台机制动画：微自动吸附（磁吸准星 / 目标锁定环 / 涟漪）+ 副炮向主炮靠拢（扇面 / 引导线 / 开火摆动）
    // 探测视野内不画普通准星，避免干扰建模视图
    if (!this.detectorVisionOpen) this.drawTurretMechanismFx(ctx);

    if (this.debug && !this.detectorVisionOpen) this.drawDebugOverlay(ctx);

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
    // 鼠标位置换弹转圈（纯程序化绘制，无美术资源）
    if (!this.detectorVisionOpen) this.drawReloadWheel(ctx);
    // 探测视野建模视图 HUD（无中央面板：四角视口 + 顶部状态条）
    this.drawDetectorVisionHud(ctx);
    if (!this.detectorVisionOpen) {
      // 鼠标位置蓄力 / 蓄力冷却环（纯程序化绘制，无美术资源）
      this.drawChargeWheel(ctx);
      // 屏幕空间探测器状态环（探测进度 / 冷却 / 接触数）
      this.drawDetectorWheel(ctx);
    }
    this.drawBaseHud(ctx);
    this.drawStarHud(ctx);
    // 顶部横幅：加入战斗（ENGAGE）/ 复活（REDEPLOY）
    this.drawSpawnBanner(ctx, viewW);
    // 右上角：非本人复活 / 补车提醒卡
    this.drawBattleNotices(ctx, viewW);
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
      else if (battle.winner === 'enemy') this.drawDefeatFinale(ctx, viewW, viewH, introA);
      else this.drawDrawFinale(ctx, viewW, viewH, t, introA);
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
    this.drawAttributionWatermark(ctx, viewW, viewH);
  }

  /** 屏幕右下角公开作者水印（低对比度、非交互，不遮挡战斗信息） */
  private drawAttributionWatermark(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.save();
    ctx.globalAlpha = 0.58;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 10px Consolas, "Microsoft YaHei", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(ATTRIBUTION.watermark, w - 12, h - 10);
    ctx.restore();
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

  /** 屏幕空间：平局终局结算（平局美术：琥珀光辉 + DRAW 绶带 + 平局徽记 + 中性星屑） */
  private drawDrawFinale(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    t: number,
    introA: number,
  ): void {
    const baseA = smooth01(introA);
    if (baseA <= 0) return;
    const art = getDrawArt();
    const pal = FINALE_ART_PALETTE;
    const cx = w / 2;
    const k = Math.min(w / 1020, h / 640);
    const cy = h * 0.44;

    ctx.save();
    // 暗场 + 琥珀 / 中性钢蓝径向光晕
    ctx.globalAlpha = baseA;
    ctx.fillStyle = 'rgba(4, 9, 18, 0.76)';
    ctx.fillRect(0, 0, w, h);
    const glow = ctx.createRadialGradient(cx, cy, 12, cx, cy, Math.max(w, h) * 0.62);
    glow.addColorStop(0, 'rgba(251, 191, 36, 0.16)');
    glow.addColorStop(0.45, 'rgba(148, 163, 184, 0.08)');
    glow.addColorStop(1, 'rgba(7, 16, 30, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // 底层：平局光辉（淡入 + 呼吸缩放 + 缓慢旋转）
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

    // 中层：DRAW 绶带（上滑淡入）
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

    // 顶层：平局徽记（回弹缩放入场 + 轻微浮动）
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

      // 徽记外圈旋转的四段琥珀弧 + 菱形刻度
      const orbitA = smooth01((t - 0.72) / 0.5);
      if (orbitA > 0) {
        ctx.save();
        ctx.translate(cx, ey);
        ctx.rotate(-t * 0.22);
        ctx.lineCap = 'round';
        for (let i = 0; i < 4; i += 1) {
          const a0 = (i * Math.PI) / 2 + 0.22;
          const a1 = a0 + 0.62;
          ctx.beginPath();
          ctx.arc(0, 0, 188 * k, a0, a1);
          ctx.globalAlpha = baseA * 0.55 * orbitA;
          ctx.strokeStyle = pal.amberLight;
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
          ctx.fillStyle = pal.amberHot;
          ctx.globalAlpha = baseA * 0.9 * orbitA;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 中性星屑：琥珀 / 钢蓝围绕徽记向外飘散
    const pColors = [pal.amberLight, pal.amber, pal.slateLight, pal.slate, pal.fireWhite];
    for (let i = 0; i < 36; i += 1) {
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

  /** 把当前战场状态投影成小地图帧数据：玩家 / 敌方、双方基地、当前镜头视野（不含炮弹） */
  private updateMinimap(dt: number): void {
    const sim = this.sim;
    const battle = sim.baseBattle;
    const p = sim.playerSim;
    const e = sim.enemySim;
    const allies = sim.units
      .filter((unit) => unit.side === 'player' && !unit.isPlayer)
      .map((unit) => ({
        x: unit.sim.x,
        y: unit.sim.y,
        hullAngle: unit.sim.hullAngle,
        alive: unit.tank.alive,
      }));
    const enemies = sim.units
      .filter((unit) => unit.side === 'enemy')
      .map((unit) => ({
        x: unit.sim.x,
        y: unit.sim.y,
        hullAngle: unit.sim.hullAngle,
        alive: unit.tank.alive,
      }));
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
      allies,
      enemies,
      playerBase: baseMarker('player'),
      enemyBase: baseMarker('enemy'),
      // 小地图视野与大地图完全同步：同一缩放倍率、同一跟随位置、同一朝向
      camera: {
        x: this.cam.x,
        y: this.cam.y,
        width: this.viewW / (CELL * this.zoom),
        height: this.viewH / (CELL * this.zoom),
      },
      rotation: this.viewAngle,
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

      const deckSprite = this.baseDeckSpriteCache.get(`${side}|${level}`);
      if (deckSprite) {
        const deckSize = BASE_ART_MASTER_SIZE * artScale;
        ctx.save();
        ctx.translate(placement.center.x * CELL, placement.center.y * CELL);
        ctx.rotate(forward);
        ctx.drawImage(deckSprite, -deckSize / 2, -deckSize / 2, deckSize, deckSize);
        ctx.restore();
      } else {
        paintBaseDeck(ctx, side, {
          centerX: placement.center.x * CELL,
          centerY: placement.center.y * CELL,
          scale: artScale,
          rotation: forward,
          damageLevel: level,
          glowPulse,
        });
      }

      for (const mount of placement.turrets) {
        const ts = state.turrets[mount.index];
        if (!ts) continue;
        const turretAlive = state.alive && ts.alive;
        const turretSprite = turretAlive ? this.baseTurretSpriteCache.get(`${side}|${level}`) : null;
        if (turretSprite) {
          const turretSize = BASE_ART_MASTER_SIZE * artScale * mount.artScale;
          ctx.save();
          ctx.translate(mount.position.x * CELL, mount.position.y * CELL);
          ctx.rotate(ts.angle);
          ctx.drawImage(turretSprite, -turretSize / 2, -turretSize / 2, turretSize, turretSize);
          ctx.restore();
        } else {
          paintBaseTurret(ctx, side, {
            centerX: mount.position.x * CELL,
            centerY: mount.position.y * CELL,
            scale: artScale * mount.artScale,
            rotation: ts.angle,
            damageLevel: turretAlive ? level : 4,
            recoil: turretAlive ? (this.baseTurretRecoil[side]?.[mount.index] ?? 0) : 0,
          });
        }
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

  /** HUD 昵称截断：按显示字符数截断，避免长昵称挤压血条 / 星阶 */
  private hudName(name: string, max: number): string {
    const chars = Array.from(name);
    return chars.length > max ? `${chars.slice(0, max).join('')}…` : name;
  }

  /** 屏幕空间：顶部双方基地耐久 HUD（昵称战术铭牌 + 耐久条 + 状态读数） */
  private drawBaseHud(ctx: CanvasRenderingContext2D): void {
    const battle = this.sim.baseBattle;
    if (!battle.active) return;
    const { viewW } = this;
    const margin = 14;
    const compact = viewW < 720;
    const barW = compact
      ? Math.max(120, (viewW - margin * 2 - 8) / 2)
      : Math.min(250, Math.max(140, viewW * 0.27));
    const plateH = compact ? 20 : 24;
    const barH = compact ? 6 : 8;
    const top = 10;
    const gap = 4;
    const barY = top + plateH + gap;
    const panelH = plateH + gap + barH + (compact ? 8 : 10);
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
      const hpNow = state.alive ? Math.ceil(state.hp) : 0;
      const displayName = this.hudName(side === 'player' ? this.playerName : this.opponentName, compact ? 6 : 12);
      const flash = this.baseFx.barFlash(side);

      // 背后薄面板：把昵称铭牌与耐久条收进同一战术终端
      ctx.fillStyle = 'rgba(7, 13, 25, 0.78)';
      ctx.fillRect(x - 6, top - 4, barW + 12, panelH);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 6.5, top - 4.5, barW + 13, panelH + 1);

      paintNicknamePlate(ctx, {
        x,
        y: top,
        width: barW,
        height: plateH,
        nickname: displayName,
        side,
        align,
        time: this.sim.simTime,
        seed: side === 'player' ? 0.7 : 3.6,
        meta: compact ? `${hpNow}/${state.maxHp}` : `${side === 'player' ? '我方' : '敌方'} ${hpNow}/${state.maxHp}`,
        compact,
        flash: flash * 0.8,
      });

      // 基地耐久条（受击闪白沿用同一数据源）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.fillRect(x, barY, barW, barH);
      ctx.fillStyle = color;
      ctx.fillRect(x, barY, barW * ratio, barH);
      if (flash > 0 && ratio > 0) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.68).toFixed(3)})`;
        ctx.fillRect(x, barY, barW * ratio, barH);
      }
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 0.5, barY - 0.5, barW + 1, barH + 1);

      // 基地名与炮塔状态做成耐久条旁的微型读数，避免挤占昵称铭牌
      if (!compact) {
        const aliveTurrets = state.alive ? state.turrets.filter((t) => t.alive).length : 0;
        const info = `${side === 'player' ? '我方基地' : '敌方基地'} · 炮塔 ${aliveTurrets}/${state.turrets.length}`;
        ctx.font = '8px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
        const infoWidth = ctx.measureText(info).width;
        const infoX = align === 'left' ? x + barW + 8 : x - 8;
        ctx.fillStyle = 'rgba(7, 13, 25, 0.66)';
        ctx.fillRect(
          align === 'left' ? infoX - 3 : infoX - infoWidth - 3,
          barY - 1,
          infoWidth + 6,
          barH + 2,
        );
        ctx.fillStyle = side === 'player' ? 'rgba(125, 211, 252, 0.78)' : 'rgba(253, 164, 175, 0.78)';
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(info, infoX, barY + barH / 2);
      }
    }
    ctx.restore();
  }

  /** 世界空间：地图四角星位的星道具（伪 3D 自转星体 + 高亮光晕，美术：src/starArt） */
  private drawStarPickups(ctx: CanvasRenderingContext2D): void {
    for (const star of this.sim.stars.activePickups) {
      paintStarPickupArt(ctx, {
        centerX: star.x * CELL,
        centerY: star.y * CELL,
        radiusPx: CELL * 0.52,
        time: this.sim.simTime,
        seed: star.siteIndex + star.pair * 2,
        remaining: star.expiresAt - this.sim.simTime,
      });
    }
  }

  /** 屏幕空间：双方星阶（★×3）与超载 / 待转移溢出星读数 */
  private drawStarHud(ctx: CanvasRenderingContext2D): void {
    const { viewW, viewH } = this;
    const pad = 14;
    const y = viewH - 46;
    const rows: Array<{ key: TankKey; align: 'left' | 'right' }> = [
      { key: 'player', align: 'left' },
      { key: 'enemy', align: 'right' },
    ];
    ctx.save();
    ctx.font = 'bold 11px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
    ctx.textBaseline = 'middle';
    for (const { key, align } of rows) {
      const tank = this.unitOf(key).tank;
      const x = align === 'left' ? pad : viewW - pad;
      const color = this.sideOf(key) === 'player' ? '#7dd3fc' : '#fda4af';
      ctx.textAlign = align;
      ctx.fillStyle = color;
      const sideLabel =
        viewW < 720
          ? this.sideOf(key) === 'player'
            ? '我方星阶'
            : '敌方星阶'
          : this.sideOf(key) === 'player'
            ? `${this.hudName(this.playerName, 12)} · 我方星阶`
            : `${this.hudName(this.opponentName, 12)} · 敌方星阶`;
      ctx.save();
      ctx.shadowColor = this.sideOf(key) === 'player' ? 'rgba(56, 189, 248, 0.65)' : 'rgba(251, 113, 133, 0.65)';
      ctx.shadowBlur = 7;
      ctx.fillText(sideLabel, x, y);
      ctx.restore();

      const dir = align === 'left' ? 1 : -1;
      const labelGap = Math.max(68, ctx.measureText(sideLabel).width + 12);
      const firstX = align === 'left' ? x + labelGap : x - labelGap;
      for (let i = 0; i < STAR_MAX_LEVEL; i += 1) {
        const cx = firstX + dir * i * 20;
        const filled = i < tank.starLevel;
        ctx.beginPath();
        traceStarPath(ctx, cx, y, 7.2);
        if (filled) {
          ctx.fillStyle = this.sideOf(key) === 'player' ? '#fde047' : '#fb923c';
          ctx.fill();
          ctx.strokeStyle = 'rgba(120, 53, 15, 0.9)';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      const extra: string[] = [];
      if (tank.overdriveActive) {
        extra.push(`超载 ${Math.max(0, tank.overdriveUntil - this.sim.simTime).toFixed(1)}s`);
      }
      if (tank.pendingOverflowStars > 0) {
        const left = Math.max(0, tank.pendingOverflowUntil - this.sim.simTime).toFixed(0);
        extra.push(`可转移星 ×${tank.pendingOverflowStars} ${left}s`);
      }
      if (this.sideOf(key) === 'player' && this.sim.stars.activePickups.length > 0) {
        let nearest: StarPickup | null = null;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const star of this.sim.stars.activePickups) {
          const dist = Math.hypot(star.x - this.sim.playerSim.x, star.y - this.sim.playerSim.y);
          if (dist < bestDist) {
            bestDist = dist;
            nearest = star;
          }
        }
        if (nearest) {
          const angle = Math.atan2(nearest.y - this.sim.playerSim.y, nearest.x - this.sim.playerSim.x);
          const dirs = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
          const dir = dirs[Math.round((angle / (Math.PI / 4) + 8) % 8) % 8];
          extra.push(`最近星 ${dir} ${bestDist.toFixed(0)}格`);
        }
      }
      if (this.sideOf(key) === 'player' && this.sim.stars.activePickups.length === 0) {
        const wait = Math.max(0, this.sim.stars.nextSpawnAt - this.sim.simTime);
        if (wait > 0) extra.push(`下一颗星 ${wait.toFixed(0)}s`);
      }
      if (extra.length > 0) {
        ctx.font = 'bold 10px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
        ctx.fillStyle = '#facc15';
        ctx.fillText(extra.join(' · '), x, y + 16);
      }
      ctx.font = 'bold 11px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
    }
    ctx.restore();
  }

  /** 车体半长 / 半宽（屏幕 px）：星阶光环与升星演出共用 */
  private tankHullMetrics(key: TankKey): { hullHalfLength: number; hullHalfWidth: number } {
    const tank = this.unitOf(key).tank;
    return starTankHullMetrics(
      tank.model.size.length * tank.cellsPerMaster * CELL,
      tank.model.size.width * tank.cellsPerMaster * CELL,
    );
  }

  /** 记录一次升星 / 超载演出（拾取星、队友转移星、满星超载共用） */
  private pushStarAscension(key: TankKey, level: number, overdrive: boolean): void {
    const sim = this.unitOf(key).sim;
    const metrics = this.tankHullMetrics(key);
    this.starAscensions.push({
      key,
      x: sim.x,
      y: sim.y,
      level,
      overdrive,
      age: 0,
      life: overdrive ? STAR_TANK_ART.overdriveLife : STAR_TANK_ART.ascensionLife,
      seed: this.sideOf(key) === 'player' ? 0.8 : 2.6,
      ...metrics,
    });
  }

  /** 玩家专属射击辅助线：从主炮炮口沿炮塔实际朝向延伸，只在本机渲染，不参与联机同步 */
  private drawPlayerFireGuide(ctx: CanvasRenderingContext2D): void {
    if (!this.sim.player.alive || this.playerAiTakeover) return;
    const player = this.sim.player;
    const turret = player.turrets.find((t) => t.weapon) ?? player.turrets[0];
    if (!turret) return;
    const angle = this.sim.weaponFiringAngle('player', turret.slotIndex);
    const pivot = turretPivotWorld(player, this.sim.playerSim, turret.slotIndex);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const maxLen = 18;
    const farX = pivot.x + dx * maxLen;
    const farY = pivot.y + dy * maxLen;
    const hit = raycastBulletWallHit(this.map, pivot.x, pivot.y, farX, farY, 'player');
    const endX = hit ? hit.x : farX;
    const endY = hit ? hit.y : farY;
    const sx = pivot.x * CELL;
    const sy = pivot.y * CELL;
    const ex = endX * CELL;
    const ey = endY * CELL;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([5, 7]);
    ctx.lineDashOffset = -this.sim.simTime * 46;
    // 外层柔光 + 内层亮线：保证沙地 / 雪地 / 夜间地图都能看清
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.62)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
    ctx.beginPath();
    ctx.arc(sx, sy, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawTank(ctx: CanvasRenderingContext2D, key: TankKey): void {
    const tank: TankRuntime = this.unitOf(key).tank;
    if (!tank.alive) return;
    const sim = this.unitOf(key).sim;
    const pxPerMaster = CELL * tank.cellsPerMaster;
    const wheelRotation =
      tank.motionRadiusMaster > 0
        ? tank.motionPhase / tank.cellsPerMaster / tank.motionRadiusMaster
        : 0;
    const hullMetrics = this.tankHullMetrics(key);
    const auraOptions = {
      centerX: sim.x * CELL,
      centerY: sim.y * CELL,
      hullAngle: sim.hullAngle,
      level: tank.starLevel,
      time: this.sim.simTime,
      seed: this.sideOf(key) === 'player' ? 0.4 : 1.9,
      overdrive: tank.overdriveActive,
      ...hullMetrics,
    };

    // 星阶地面光环：画在车体之下，星阶越高层数越多
    paintStarTankGroundAura(ctx, auraOptions);

    // 反向换挡顿挫：履带扬尘画在地面，整车变换只作用于车体 / 炮塔 / 星阶车体外观
    const shiftVisual = resolveReverseShiftVisual(sim.reverseShift, sim.hullAngle, CELL);
    if (shiftVisual) {
      if (shiftVisual.dust > 0.01) {
        paintReverseShiftDust(ctx, {
          centerX: sim.x * CELL,
          centerY: sim.y * CELL,
          hullAngle: sim.hullAngle,
          travelDir: shiftVisual.travelDir,
          strength: shiftVisual.dust,
          cellPx: CELL,
        });
      }
      ctx.save();
      ctx.translate(shiftVisual.offsetX, shiftVisual.offsetY);
      if (shiftVisual.roll !== 0 || shiftVisual.squash !== 1) {
        const cx = sim.x * CELL;
        const cy = sim.y * CELL;
        ctx.translate(cx, cy);
        ctx.rotate(shiftVisual.roll);
        ctx.rotate(sim.hullAngle);
        ctx.scale(shiftVisual.squash, 1);
        ctx.rotate(-sim.hullAngle);
        ctx.translate(-cx, -cy);
      }
    }

    const liveDetector = tank.detector;
    const liveDetectorKind =
      liveDetector && isDetectorOperational(liveDetector.state) ? liveDetector.kind : '';
    const chassisSprite = this.chassisSpriteCache.get(
      `${this.chassisSpriteKey(tank, liveDetectorKind)}|${this.wheelFrameIndex(wheelRotation)}`,
    );
    if (chassisSprite) {
      const spriteSize = CHASSIS_MASTER_SIZE * pxPerMaster;
      ctx.save();
      ctx.translate(sim.x * CELL, sim.y * CELL);
      ctx.rotate(sim.hullAngle);
      ctx.drawImage(chassisSprite, -spriteSize / 2, -spriteSize / 2, spriteSize, spriteSize);
      ctx.restore();
    } else {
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
    }
    // 全部炮塔共用的转动平台独立图层：平台相对车体的转角 = 平台世界朝向 − 车体航向
    // （同一底盘所有炮塔共用一个平台转角，全部炮塔安装座随平台绕平台回转中心整体回转）
    const platformAngle = sim.turrets[0]?.angle ?? sim.hullAngle;
    const platformRotation = platformAngle - sim.hullAngle;
    const platformSprite = this.platformSpriteCache.get(
      `${tank.model.id}|${tank.blueprint.mountType ?? 'universal'}`,
    );
    if (platformSprite) {
      const platform = tank.model.platform;
      ctx.save();
      ctx.translate(sim.x * CELL, sim.y * CELL);
      ctx.rotate(sim.hullAngle);
      ctx.scale(pxPerMaster / 2, pxPerMaster / 2);
      ctx.translate(platform.x * 2, platform.y * 2);
      ctx.rotate(platformRotation);
      ctx.translate(-platform.x * 2, -platform.y * 2);
      ctx.drawImage(platformSprite, 0, 0, CHASSIS_MASTER_SIZE * 2, CHASSIS_MASTER_SIZE * 2);
      ctx.restore();
    } else {
      paintTurretPlatform(ctx, tank.model.id, {
        centerX: sim.x * CELL,
        centerY: sim.y * CELL,
        scale: pxPerMaster,
        rotation: sim.hullAngle,
        platformRotation,
        mountType: tank.blueprint.mountType,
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

    // 星阶车体外观：金色轮廓 + 环绕车体的伪 3D 星徽（超载时追加速度流光）
    paintStarTankOverlay(ctx, auraOptions);
    if (shiftVisual) ctx.restore();
  }


  /** 世界空间：探测器被击毁爆闪列表（美术：src/detectorArt/detectorFxArt*） */
  private drawDetectorBursts(ctx: CanvasRenderingContext2D): void {
    for (const burst of this.detectorBursts) {
      paintDetectorDestroyBurst(ctx, {
        x: burst.x * CELL,
        y: burst.y * CELL,
        kind: burst.kind,
        progress: clamp(burst.age / Math.max(1e-6, burst.life), 0, 1),
        scale: 1.35,
        seed: burst.seed,
      });
    }
  }

  /** 世界空间：探测视野建模视图（世界底片 / 墙体线框 / 单位轮廓 / 扫描 / 接触） */
  private drawDetectorVisionWorld(ctx: CanvasRenderingContext2D): void {
    if (!this.detectorVisionOpen) return;
    const tank = this.sim.player;
    const det = tank.detector;
    if (!tank.alive || !det || !isDetectorOperational(det.state)) return;
    const sim = this.sim.playerSim;
    const frame = det.frame;
    const spec = det.spec;
    const time = this.sim.simTime;
    const viewCellsW = this.viewW / (CELL * this.zoom);
    const viewCellsH = this.viewH / (CELL * this.zoom);
    const pad = Math.max(viewCellsW, viewCellsH) * 0.75;
    const bounds = {
      minX: this.cam.x - pad,
      minY: this.cam.y - pad,
      maxX: this.cam.x + viewCellsW + pad,
      maxY: this.cam.y + viewCellsH + pad,
    };
    const cellPx = CELL * this.zoom;
    const gridStep = cellPx >= 64 ? 2 : cellPx >= 32 ? 5 : 10;
    // 世界层坐标单位是「格 × CELL」；建模底片参数是格，这里统一换算成像素
    paintDetectorVisionBackdrop(ctx, {
      minX: bounds.minX * CELL,
      minY: bounds.minY * CELL,
      maxX: bounds.maxX * CELL,
      maxY: bounds.maxY * CELL,
      gridStep: gridStep * CELL,
      time,
    });

    // 墙体建模线框（视口裁剪）
    for (const wall of this.sim.map.walls) {
      const b = detectorVisionWallBounds(wall);
      if (b.maxX < bounds.minX || b.minX > bounds.maxX || b.maxY < bounds.minY || b.minY > bounds.maxY) continue;
      const color =
        wall.ownerSide === 'player'
          ? DETECTOR_VISION_PALETTE.wallPlayer
          : wall.ownerSide === 'enemy'
            ? DETECTOR_VISION_PALETTE.wallEnemy
            : DETECTOR_VISION_PALETTE.wallNeutral;
      // 墙体绘制函数使用世界格坐标，缩放到世界层像素坐标
      ctx.save();
      ctx.scale(CELL, CELL);
      paintDetectorVisionWall(ctx, { wall, color });
      ctx.restore();
    }

    // 基地结构轮廓
    if (this.sim.baseBattle.active) {
      for (const side of ['player', 'enemy'] as const) {
        const placement = this.sim.baseBattle.placements[side];
        if (!placement) continue;
        paintDetectorVisionUnit(ctx, {
          x: placement.center.x * CELL,
          y: placement.center.y * CELL,
          radiusPx: 5.4 * CELL,
          angle: 0,
          color: DETECTOR_VISION_PALETTE.base,
          label: side === 'player' ? 'BASE' : 'HOSTILE BASE',
          time,
          seed: side === 'player' ? 4.1 : 6.3,
        });
      }
    }

    // 星道具四角星
    for (const star of this.sim.stars.activePickups) {
      paintDetectorVisionStar(ctx, { x: star.x * CELL, y: star.y * CELL, radiusPx: 4.2 * CELL, time });
    }

    // 坦克建模符号
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const unit = this.unitOf(key).tank;
      if (!unit.alive) continue;
      const us = this.unitOf(key).sim;
      const radiusPx = Math.max(9, unit.model.size.length * unit.cellsPerMaster * CELL * 0.7);
      paintDetectorVisionUnit(ctx, {
        x: us.x * CELL,
        y: us.y * CELL,
        radiusPx,
        angle: us.hullAngle,
        turretAngle: us.turrets[0]?.angle ?? null,
        color: this.sideOf(key) === 'player' ? DETECTOR_VISION_PALETTE.unitPlayer : DETECTOR_VISION_PALETTE.unitEnemy,
        label: this.sideOf(key) === 'player' ? 'YOU' : 'HOSTILE',
        time,
        seed: this.sideOf(key) === 'player' ? 0.7 : 1.9,
      });
    }

    // 炮弹光点 / 短尾迹
    for (const shell of this.sim.shells) {
      paintDetectorVisionShell(ctx, {
        x: shell.x * CELL,
        y: shell.y * CELL,
        vx: shell.vx,
        vy: shell.vy,
        time,
      });
    }

    // 探测器扫描幕与接触标记（只在建模视图内出现）
    const cx = sim.x * CELL;
    const cy = sim.y * CELL;
    const glow = detectorPhaseGlow(frame?.phase ?? det.state.phase);
    const platformAngle = sim.turrets[0]?.angle ?? sim.hullAngle;
    if (spec.kind === 'infrared') {
      const beam = frame?.kind === 'infrared' ? frame.beam : null;
      paintInfraredSweep(ctx, {
        centerX: cx,
        centerY: cy,
        rangePx: spec.range * CELL,
        centerAngle: platformAngle,
        beamAngle: beam?.angle ?? platformAngle,
        halfAngleDeg: spec.halfAngleDeg,
        active: frame?.phase === 'active' && beam !== null,
        glow,
        time,
        seed: 1.7,
      });
    } else {
      const wave = frame?.kind === 'radar' ? frame.wave : null;
      paintRadarSweep(ctx, {
        centerX: cx,
        centerY: cy,
        maxRangePx: spec.range * CELL,
        waveRadiusPx: wave ? wave.radius * CELL : 0,
        rangeStepPx: spec.rangeStep * CELL,
        active: frame?.phase === 'active' && wave !== null,
        glow,
        time,
        seed: 2.9,
      });
    }
    if (frame) {
      for (const c of frame.contacts) {
        paintDetectorContact(ctx, {
          x: c.x * CELL,
          y: c.y * CELL,
          kind: c.kind,
          targetClass: c.targetClass,
          iff: c.iff,
          errorRadiusPx: c.errorRadius * CELL,
          targetHeading: c.kind === 'infrared' && c.targetClass === 'vehicle' ? c.targetHeading : null,
          originX: cx,
          originY: cy,
          time,
          seed: 3.1,
        });
        const style = detectorContactStyle(c.targetClass, c.iff, c.kind);
        const tag =
          c.iff === 'enemy'
            ? '·敌'
            : c.iff === 'friendly'
              ? '·友'
              : c.targetClass === 'star'
                ? '·星'
                : '';
        const label = `${c.trackId}${tag} ${c.distance.toFixed(1)}格`;
        ctx.save();
        ctx.font = 'bold 11px Consolas, "Cascadia Code", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(3, 12, 24, 0.8)';
        ctx.fillRect(c.x * CELL + 14, c.y * CELL - 22, tw + 8, 16);
        ctx.fillStyle = style.color;
        ctx.fillText(label, c.x * CELL + 18, c.y * CELL - 14);
        ctx.restore();
      }
    }
  }

  /** 屏幕空间：探测视野 HUD（无中央面板，仅四角视口 + 状态条） */
  private drawDetectorVisionHud(ctx: CanvasRenderingContext2D): void {
    if (!this.detectorVisionOpen) return;
    const tank = this.sim.player;
    const det = tank.detector;
    if (!tank.alive || !det || !isDetectorOperational(det.state)) return;
    const frame = det.frame;
    const phase = frame?.phase ?? det.state.phase;
    const contacts = frame?.contacts.length ?? 0;
    const visionKey = this.bindings.detectorVision ? formatKeyCode(this.bindings.detectorVision) : '未绑定';
    const detectorKey = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '未绑定';
    paintDetectorVisionHud(ctx, {
      viewW: this.viewW,
      viewH: this.viewH,
      kind: det.kind,
      phase,
      statusText: detectorScopeStatusText(
        phase,
        frame?.activeLeft ?? det.state.activeLeft,
        frame?.cooldownLeft ?? det.state.cooldownLeft,
        contacts,
      ),
      contacts,
      time: this.sim.simTime,
      visionKey,
      detectorKey,
    });
  }

  /** 屏幕空间：探测器状态环（探测进度 / 冷却 / 接触数；无音效） */
  private drawDetectorWheel(ctx: CanvasRenderingContext2D): void {
    const tank = this.sim.player;
    const det = tank.detector;
    if (!det || !tank.alive) return;
    const frame = det.frame;
    const phase = frame?.phase ?? det.state.phase;
    const destroyed = !isDetectorOperational(det.state);
    const x = this.viewW / 2 + 86;
    const y = this.viewH - 62;
    paintDetectorWheel(ctx, {
      x,
      y,
      kind: det.kind,
      phase,
      activeLeft: frame?.activeLeft ?? det.state.activeLeft,
      maxActiveTime: det.spec.maxActiveTime,
      cooldownLeft: frame?.cooldownLeft ?? det.state.cooldownLeft,
      cooldown: det.spec.cooldown,
      contacts: frame?.contacts.length ?? 0,
      time: this.sim.simTime,
      seed: 11.3,
      destroyed,
    });
    const keyName = this.bindings.detector ? formatKeyCode(this.bindings.detector) : '未绑定';
    const visionKey = this.bindings.detectorVision ? formatKeyCode(this.bindings.detectorVision) : '未绑定';
    const label = destroyed ? '探测器已击毁' : det.kind === 'infrared' ? '红外探测' : '雷达探测';
    ctx.save();
    ctx.font = 'bold 10px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = destroyed ? '#fb7185' : det.kind === 'infrared' ? '#fdba74' : '#67e8f9';
    ctx.fillText(`${label} · ${keyName} 探测 · ${visionKey} 视野`, x, y + 42);
    ctx.restore();
  }

  /**
   * 世界空间：蓄力锁定提示（探测器接触 → 蓄力自瞄）。
   * - 只在坦克蓄力中且有锁定时绘制；红外 = 青蓝、雷达 = 琥珀；
   * - 从首个炮塔枢轴到锁定点画流动细虚线，锁定点画旋转四段括弧 + 中心点；
   * - 雷达锁定叠加量化误差圈（errorRadius），提醒玩家“这只是概略位置”；
   * - 纯 Canvas 程序化绘制，不引入随机源（时间驱动的确定性动画）。
   */
  private drawChargeLockFx(ctx: CanvasRenderingContext2D): void {
    const time = this.sim.simTime;
    const keys: readonly TankKey[] = this.sim.units.map((unit) => unit.key);
    for (const key of keys) {
      const tank = this.unitOf(key).tank;
      const lock = tank.chargeLock;
      if (!tank.alive || !tank.chargeActive || !lock) continue;
      const sim = this.unitOf(key).sim;
      const pivot = turretPivotWorld(tank, sim, tank.turrets[0]?.slotIndex ?? 0);
      const px = pivot.x * CELL;
      const py = pivot.y * CELL;
      const x = lock.x * CELL;
      const y = lock.y * CELL;
      const accent = lock.source === 'infrared' ? '56, 189, 248' : '251, 191, 36';

      ctx.save();
      // 炮塔枢轴 → 锁定点的流动虚线
      const dx = x - px;
      const dy = y - py;
      const dist = Math.hypot(dx, dy);
      if (dist > 10) {
        const ux = dx / dist;
        const uy = dy / dist;
        ctx.strokeStyle = `rgba(${accent}, 0.45)`;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 6]);
        ctx.lineDashOffset = -((time * 52) % 11);
        ctx.beginPath();
        ctx.moveTo(px + ux * 16, py + uy * 16);
        ctx.lineTo(x - ux * 11, y - uy * 11);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 雷达量化误差圈：锁定点只是“大概在这片”
      if (lock.errorRadius > 0) {
        ctx.strokeStyle = `rgba(${accent}, 0.5)`;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.arc(x, y, lock.errorRadius * CELL, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 旋转四段锁定括弧 + 中心点
      const lockR = (HIT_RADIUS + 0.32) * CELL;
      ctx.strokeStyle = `rgba(${accent}, 0.9)`;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let i = 0; i < 4; i += 1) {
        const a0 = time * 1.1 + (i * Math.PI) / 2 + 0.2;
        ctx.beginPath();
        ctx.arc(x, y, lockR, a0, a0 + 0.82);
        ctx.stroke();
      }
      ctx.fillStyle = `rgba(${accent}, 0.95)`;
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * 世界空间：阵亡期间在己方基地停机坪的读秒（复活倒计时环中心的整秒大字 + 环下标签）。
   * 阵亡位置不再保留倒计时——镜头已移回基地，读秒只发生在基地停机坪（复活点）。
   */
  private drawRespawnHints(ctx: CanvasRenderingContext2D): void {
    if (this.spectatorActive) return;
    const keys: readonly TankKey[] = this.sim.units.map((unit) => unit.key);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const key of keys) {
      const tank = this.unitOf(key).tank;
      if (tank.alive || this.sim.baseBattle.isOver) continue;
      const spawn = this.unitOf(key).spawn;
      const cx = spawn.x * CELL;
      const cy = spawn.y * CELL;
      const remain = Math.max(0, tank.respawnAt - this.sim.simTime);
      const sinceDeath = Math.max(0, RESPAWN_DELAY - remain);
      const fadeIn = smooth01(clamp(sinceDeath / 0.22, 0, 1));
      const seconds = Math.max(1, Math.ceil(remain - 1e-4));
      // 整秒切换瞬间数字弹一下（remain 刚跨过整数时 frac 最大 → pop 最大，随后回落到 1）
      const frac = remain - Math.floor(remain);
      const pop = 1 + 0.16 * Math.pow(clamp(frac, 0, 1), 3);
      const color = this.sideOf(key) === 'player' ? '#7dd3fc' : '#fda4af';
      const glow =
        this.sideOf(key) === 'player' ? 'rgba(125, 211, 252, 0.7)' : 'rgba(253, 164, 175, 0.65)';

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
      ctx.fillText(
        this.sideOf(key) === 'player' ? '秒后重生 · 基地停机坪' : '秒后重生 · 敌方基地停机坪',
        cx,
        cy + 31,
      );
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
    const keys: readonly TankKey[] = this.sim.units.map((unit) => unit.key);
    for (const key of keys) {
      const tank = this.unitOf(key).tank;
      if (tank.alive || this.sim.baseBattle.isOver) continue;
      const spawn = this.unitOf(key).spawn;
      const remain = Math.max(0, tank.respawnAt - this.sim.simTime);
      paintSpawnRing(ctx, this.sideOf(key), {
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

  /** 复活提醒音效：仅本地播放；未初始化音频时静默 */
  private playBattleNoticeAudio(kind: 'enemy' | 'ally'): void {
    if (!this.soundEnabled) return;
    if (!this.battleNoticeAudio) this.battleNoticeAudio = new BattleNoticeAudio();
    this.battleNoticeAudio.play(kind);
  }

  /** 屏幕右上角：非本人复活 / 补车提醒卡 */
  private drawBattleNotices(ctx: CanvasRenderingContext2D, w: number): void {
    for (let index = 0; index < this.battleNotices.length; index += 1) {
      paintBattleNotice(ctx, this.battleNotices[index]!, w, index);
    }
  }

  /* ───────────────────────── 炮台机制动画（微自动吸附 / 副炮靠拢） ───────────────────────── */

  /**
   * 始终绘制的炮台机制动画层（不受“调试覆盖层”开关影响，无文字）：
   * 1) 微自动吸附：原始准星 → 吸附准星之间的磁吸流动虚线 + 指向吸附点的箭头 + 收缩旋转的敌方锁定环 + 吸附锁定括号；
   * 2) 进入 / 离开吸附区瞬间在准星处扩散的涟漪。
   * （副炮向主炮靠拢只表现为副炮台炮管缓缓转向主炮瞄准方向，不画辅助线、不出文字。）
   */
  /**
   * 在世界层中绘制准星时抵消镜头旋转：
   * 准星大小继续随地图缩放变化，但其十字方向始终保持屏幕水平 / 垂直，不跟着地图转动。
   */
  private alignCrosshairToScreen(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.translate(x, y);
    ctx.rotate(-this.viewAngle);
    ctx.translate(-x, -y);
  }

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
    if (!player.alive || !this.pointerInside || this.playerAiTakeover) return;
    const rawX = this.mouseWorld.x * CELL;
    const rawY = this.mouseWorld.y * CELL;
    const leadSlot = player.turrets[0]?.slotIndex ?? 0;
    const assist = this.sim.playerAssistedAim(leadSlot, { x: this.mouseWorld.x, y: this.mouseWorld.y });
    const snapped = !!(assist && assist.active && assist.pull > 1e-4);

    if (!snapped) {
      // 普通准星：换弹时缩小并转为琥珀色，提示“装填中暂时不能开火”
      const reloading = player.turrets.some((t) => t.weapon && t.reloadLeft > 0);
      const ringR = reloading ? 5.5 : 7;
      const tickOut = reloading ? 10.5 : 12;
      ctx.save();
      // 抵消地图旋转：准星只随缩放改变大小，方向始终保持屏幕坐标轴方向
      this.alignCrosshairToScreen(ctx, rawX, rawY);
      ctx.strokeStyle = reloading ? 'rgba(251, 191, 36, 0.9)' : 'rgba(125, 211, 252, 0.9)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rawX, rawY, ringR, 0, Math.PI * 2);
      ctx.moveTo(rawX - tickOut, rawY);
      ctx.lineTo(rawX - 4, rawY);
      ctx.moveTo(rawX + 4, rawY);
      ctx.lineTo(rawX + tickOut, rawY);
      ctx.moveTo(rawX, rawY - tickOut);
      ctx.lineTo(rawX, rawY - 4);
      ctx.moveTo(rawX, rawY + 4);
      ctx.lineTo(rawX, rawY + tickOut);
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
    // 同样抵消地图旋转，保证准星方向固定
    this.alignCrosshairToScreen(ctx, rawX, rawY);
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
    // 抵消地图旋转后再做自身的缓慢转动：方向不随地图变化
    ctx.rotate(-this.viewAngle + time * 0.7);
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

  /* ───────────────────────── 换弹 / 蓄力反馈（纯程序化绘制，无美术资源） ───────────────────────── */

  /** 世界空间：炮塔换弹时的小股枪烟（由 stepEffects 推进的计时列表绘制） */
  private drawReloadSmokes(ctx: CanvasRenderingContext2D): void {
    for (const smoke of this.reloadSmokes) {
      paintReloadSmoke(ctx, {
        x: smoke.x * CELL,
        y: smoke.y * CELL,
        progress: clamp(smoke.age / Math.max(1e-6, smoke.life), 0, 1),
        seed: smoke.seed,
      });
    }
  }

  /** 当前 HUD 需要提示的蓄力炮塔：平台正在蓄力或冷却中时取首个带蓄力机制的武器作代表 */
  private chargeHudTurret(): TankRuntime['turrets'][number] | null {
    const player = this.sim.player;
    if (!player.alive) return null;
    if (!player.chargeActive && player.chargeCooldown <= 0) return null;
    return player.turrets.find((t) => getTurretChargeSpec(t.weaponId)) ?? null;
  }

  /** 世界空间：炮台平台蓄力时，所有已装武器的炮口绘制蓄力光球 / 压力环 / 黄铜粒子 */
  private drawChargeMuzzleAuras(ctx: CanvasRenderingContext2D): void {
    for (const key of this.sim.units.map((unit) => unit.key)) {
      const tank = this.unitOf(key).tank;
      if (!tank.alive || !tank.chargeActive) continue;
      const sim = this.unitOf(key).sim;
      const progress = tank.chargeDuration > 0 ? clamp(tank.charge / tank.chargeDuration, 0, 1) : 0;
      for (const turret of tank.turrets) {
        if (!turret.weapon) continue;
        const spec = getTurretChargeSpec(turret.weaponId);
        if (!spec) continue;
        const pivot = turretPivotWorld(tank, sim, turret.slotIndex);
        const angle = this.sim.weaponFiringAngle(key, turret.slotIndex);
        const muzzleLocal = WEAPON_MODELS[turret.weapon.id].muzzle;
        const muzzleDist = Math.max(0.25, muzzleLocal[0] * turret.sizeScale * tank.cellsPerMaster) * CELL;
        paintChargeMuzzleAura(ctx, {
          x: pivot.x * CELL + Math.cos(angle) * muzzleDist,
          y: pivot.y * CELL + Math.sin(angle) * muzzleDist,
          angle,
          scale: turret.sizeScale,
          progress,
          time: this.sim.simTime,
          seed: turret.slotIndex * 11.3 + (this.sideOf(key) === 'player' ? 0.7 : 3.9),
          accent: weaponAccentColor(turret.weapon.id),
          visual: spec.visual,
          ready: progress >= 1 - 1e-6,
        });
      }
    }
  }

  /** 世界空间：蓄力齐射释放爆闪列表（美术：src/chargeArt · 无音频） */
  private drawChargeBursts(ctx: CanvasRenderingContext2D): void {
    for (const burst of this.chargeBursts) {
      paintChargeReleaseBurst(ctx, {
        x: burst.x * CELL,
        y: burst.y * CELL,
        angle: burst.angle,
        scale: burst.scale,
        progress: clamp(burst.age / Math.max(1e-6, burst.life), 0, 1),
        shots: burst.shots,
        visual: burst.visual,
        accent: burst.accent,
        seed: burst.seed,
      });
    }
  }

  /** 屏幕空间：鼠标位置蓄力 / 共享冷却环（美术：src/chargeArt · 无音频） */
  private drawChargeWheel(ctx: CanvasRenderingContext2D): void {
    if (!this.pointerInside || !this.sim.player.alive) return;
    const turret = this.chargeHudTurret();
    if (!turret) return;
    const spec = getTurretChargeSpec(turret.weaponId);
    if (!spec) return;
    const player = this.sim.player;
    const progress = player.chargeDuration > 0 ? clamp(player.charge / player.chargeDuration, 0, 1) : 0;
    const shots = player.turrets.reduce((sum, t) => {
      const s = getTurretChargeSpec(t.weaponId);
      if (!s || !t.weapon) return sum;
      const base = WEAPON_CATALOG[t.weapon.id];
      const rate = chargeRateScale(base.fireInterval, t.weapon.fireInterval);
      const ratio = Math.min(1, player.charge / Math.max(1e-9, s.chargeTime / rate));
      return sum + Math.max(s.minShots, chargeShotCountByRatio(s, ratio));
    }, 0);
    const cooldownProgress =
      player.chargeCooldownDuration > 0 ? 1 - player.chargeCooldown / player.chargeCooldownDuration : 1;
    const reloading = this.activeReloadTurret() !== null;
    paintChargeWheel(ctx, {
      x: this.mouseCss.x + (reloading ? 34 : 0),
      y: this.mouseCss.y - (reloading ? 32 : 0),
      time: this.sim.simTime,
      active: player.chargeActive,
      ready: player.chargeActive && progress >= 1 - 1e-6,
      progress,
      cooldownRemain: player.chargeCooldown,
      cooldownProgress,
      ammo: player.chargeAmmo,
      ammoMax: player.chargeAmmoMax,
      shots,
      accent: weaponAccentColor(turret.weaponId),
      visual: spec.visual,
    });
  }

  /** 玩家当前最需要提示的换弹炮塔：主武器优先，其余按炮位顺序 */
  private activeReloadTurret(): TankRuntime['turrets'][number] | null {
    const player = this.sim.player;
    if (!player.alive) return null;
    const reloading = player.turrets.filter((t) => t.weapon && t.reloadLeft > 0);
    if (reloading.length === 0) return null;
    const leadSlot = player.turrets[0]?.slotIndex ?? 0;
    return reloading.find((t) => t.slotIndex === leadSlot) ?? reloading[0] ?? null;
  }

  /**
   * 屏幕空间：鼠标位置换弹转圈（无美术资源，纯 Canvas 程序绘制）。
   * - 进度弧从顶部开始顺时针增长，中心显示剩余秒数；
   * - 外圈三枚刻度每 1/4 装填跳一齿，转圈带棘轮式顿挫；
   * - 换弹开始弹入 / 完成扩散均只做 0.2s 级小动画，不抢瞄准视线。
   */
  private drawReloadWheel(ctx: CanvasRenderingContext2D): void {
    if (!this.pointerInside || !this.sim.player.alive) return;
    const doneFx = this.reloadDoneFx;
    const done = doneFx.age < doneFx.life ? clamp(doneFx.age / Math.max(1e-6, doneFx.life), 0, 1) : -1;
    const turret = this.activeReloadTurret();
    if (!turret && done < 0) return;
    const progress = turret ? clamp(turret.fireState?.reloadProgress ?? 0, 0, 1) : 0;
    const remain = turret ? Math.max(0, turret.reloadLeft) : 0;
    const pop =
      turret && this.reloadStartFx.slotIndex === turret.slotIndex
        ? 1 - clamp(this.reloadStartFx.age / Math.max(1e-6, this.reloadStartFx.life), 0, 1)
        : 0;
    paintReloadWheel(ctx, {
      x: this.mouseCss.x,
      y: this.mouseCss.y,
      progress,
      remain,
      time: this.sim.simTime,
      pop,
      done,
      wheel: turret !== null,
      accent: turret?.weapon ? weaponAccentColor(turret.weapon.id) : '#fbbf24',
    });
  }

  /** 在玩家炮塔位置生成一小股换弹枪烟（纯程序化美术，无音频） */
  private spawnReloadSmoke(slotIndex: number, life: number): void {
    const pivot = turretPivotWorld(this.sim.player, this.sim.playerSim, slotIndex);
    this.reloadSmokes.push({
      x: pivot.x + 0.08,
      y: pivot.y - 0.12,
      age: 0,
      life,
      seed: slotIndex * 31 + this.reloadSmokes.length * 7 + 3,
    });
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

    const keys: readonly TankKey[] = this.sim.units.map((unit) => unit.key);
    for (const key of keys) {
      const tank = this.unitOf(key).tank;
      if (!tank.alive) continue;
      const sim = this.unitOf(key).sim;
      const sx = sim.x * CELL;
      const sy = sim.y * CELL;
      const color = this.sideOf(key) === 'player' ? '#38bdf8' : '#fb7185';

      // 车体碰撞圈
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle =
        this.sideOf(key) === 'player' ? 'rgba(56, 189, 248, 0.8)' : 'rgba(251, 113, 133, 0.8)';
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
      const slotInfo = p.assembled.slots.find((slot) => slot.index === turret.slotIndex);
      const roleText = slotInfo?.role === 'secondary' ? '· 副武器' : slotInfo?.role === 'primary' ? '· 主武器' : '';
      const chargeSpec = getTurretChargeSpec(turret.weaponId);
      const chargeText = chargeSpec ? ` · ${chargeSpec.label}` : '';
      const status =
        turret.reloadLeft > 0
          ? `换弹中 ${turret.reloadLeft.toFixed(2)}s${chargeText}`
          : turret.cooldown > 0
            ? `间隔 ${turret.cooldown.toFixed(2)}s${chargeText}`
            : `就绪${chargeText}`;
      lines.push(
        `  炮位${turret.slotIndex + 1} ${roleText} ${w.name} 伤害 ${w.damage.toFixed(0)} · 射速 ${w.fireInterval.toFixed(2)}s · 弹药 ${turret.ammo}/${w.magazineSize} · ${status}`,
      );
    }
    const chargeTurrets = p.turrets.filter((t) => getTurretChargeSpec(t.weaponId));
    if (chargeTurrets.length > 0) {
      const chargeState = p.chargeActive
        ? `蓄力中 ${Math.round((p.charge / Math.max(1e-6, p.chargeDuration)) * 100)}%`
        : p.chargeCooldown > 0
          ? `共享蓄力CD ${p.chargeCooldown.toFixed(2)}s`
          : `蓄力弹 ${p.chargeAmmo}/${p.chargeAmmoMax}`;
      const lock = p.chargeLock;
      const lockSource = lock?.source === 'infrared' ? '红外' : '雷达';
      const lockState = p.chargeActive
        ? lock
          ? ` · 锁定 ${lockSource} ${lock.trackId} ${lock.distance.toFixed(1)}格`
          : ' · 无锁定'
        : '';
      lines.push(
        `  炮台蓄力 ${chargeState}${lockState} · 机制 ${chargeTurrets
          .map((t) => getTurretChargeSpec(t.weaponId)!.label)
          .join(' / ')}`,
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
        .map((c) => {
          const iffTag =
            c.iff === 'enemy'
              ? '·敌'
              : c.iff === 'friendly'
                ? '·友'
                : c.targetClass === 'star'
                  ? '·星'
                  : '';
          return `${c.trackId}${iffTag} ${c.distance.toFixed(1)}格`;
        })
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
