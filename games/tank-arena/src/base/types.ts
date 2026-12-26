/**
 * 基地模块数据类型定义（纯类型，无运行时代码）
 *
 * 【模块边界】
 * - 本目录（src/base/）为独立的基地模块，只依赖地图几何（mapModel / mapTerrain）与武器数值（weapons）；
 * - 不 import 整合版（src/game/）、界面、渲染或音频文件，可在 Node 中直接测试；
 * - 所有坐标单位为「格」（与地图、武器射程、车体碰撞半径同尺度），角度除注明 Deg 外均为弧度。
 */

import type { Point } from '../mapModel';
import type { BiomeId } from '../mapTerrain';
import type { HitResult, WeaponKind, WeaponSpec } from '../weapons/types';

/** 基地归属方：与整合版 TankKey 使用相同字面量，便于后续直接对接 */
export type BaseSide = 'player' | 'enemy';

/** 基地统一规格（HP / 防御 / 体积 / 出生停机坪 / 复活延迟） */
export interface BaseSpec {
  /** 基地耐久上限（HP） */
  readonly maxHp: number;
  /** 基地抗穿防御值 DEF（与武器穿深、车体防御同尺度） */
  readonly defense: number;
  /** 基地核心半径（格）：炮弹命中判定圆、坦克碰撞障碍圆 */
  readonly coreRadius: number;
  /** 基地平台半径（格）：安装范围与炮塔防御圈示意；平台不阻挡坦克行驶 */
  readonly footprintRadius: number;
  /** 出生停机坪到基地核心中心的距离（格）：基地核心向本方底线后退这么多，让出前方出生位 */
  readonly spawnApronDistance: number;
  /** 阵亡后重生延迟（秒），与整合版 RESPAWN_DELAY 保持一致 */
  readonly respawnDelay: number;
}

/** 基地防御炮塔规格（固定式自动炮塔，炮塔本身可被击毁） */
export interface BaseTurretSpec {
  readonly id: string;
  readonly name: string;
  /** 炮塔武器规格（沿用武器域数值与公式；id 仍为目录武器，便于复用弹道与表现） */
  readonly weapon: WeaponSpec;
  /** 防御范围（格）：索敌、锁定与开火的交战半径；墙体遮挡视线时无法索敌 */
  readonly engagementRange: number;
  /** 炮塔最大回转角速度（度/秒） */
  readonly traverseSpeedDegPerSec: number;
  /** 火控锁定时间（秒）：新目标进入射界后需持续跟踪这么久才允许开火 */
  readonly acquireTime: number;
  /** 开火容差（度）：炮口指向与目标方位偏差不超过该角度才开火 */
  readonly fireToleranceDeg: number;
  /** 炮口偏移（格）：炮弹从炮塔中心沿炮口方向前移这么多生成 */
  readonly muzzleOffset: number;
  /** 炮塔耐久上限（HP）：归零即被击毁、停止开火 */
  readonly maxHp: number;
  /** 炮塔抗穿防御值 DEF（与车体 / 基地 / 墙体同一套 evaluateHit 公式） */
  readonly defense: number;
  /** 炮塔命中判定半径（格）：敌方炮弹线段与炮塔中心圆的交点先于塔墙时命中炮塔 */
  readonly hitRadius: number;
}

/** 防御炮塔定位：主炮塔（核心同轴）或副炮塔（平台两侧近防） */
export type BaseTurretRole = 'main' | 'secondary';

/** 防御炮塔布局规格（基地模块内部配置：装在哪儿、用什么规格、美术缩放） */
export interface BaseTurretMountSpec {
  readonly index: number;
  readonly role: BaseTurretRole;
  readonly spec: BaseTurretSpec;
  /** 相对基地核心的局部偏移：localX 沿基地正面（朝敌方）方向，localY 沿侧向（格） */
  readonly localX: number;
  readonly localY: number;
  /** 美术缩放（主炮塔 1，副炮塔按比例缩小） */
  readonly artScale: number;
}

/** 单座防御炮塔的落地位置与初始朝向 */
export interface BaseTurretMountPlacement {
  readonly index: number;
  readonly role: BaseTurretRole;
  readonly position: Point;
  /** 初始炮口朝向（弧度，面向敌方基地） */
  readonly initialAngle: number;
  readonly artScale: number;
}

/** 单方基地的选址结果 */
export interface BasePlacement {
  readonly side: BaseSide;
  readonly biome: BiomeId;
  /** 基地核心中心 */
  readonly center: Point;
  /** 坦克出生 / 复活点（基地前方停机坪，沿用地图原有出生点） */
  readonly spawn: Point;
  /** 出生朝向（弧度，面向敌方出生点） */
  readonly spawnFaceAngle: number;
  /** 全部防御炮塔的落地位置与初始朝向（index 0 为主炮塔） */
  readonly turrets: readonly BaseTurretMountPlacement[];
}

/** 双方基地选址 */
export type BasePlacements = Readonly<Record<BaseSide, BasePlacement>>;

/** 单张地图的基地选址设计说明（设计思路数据化） */
export interface BaseSiteDesign {
  readonly biome: BiomeId;
  /** 玩家基地坐落位置（敌方基地为其关于地图中线的严格镜像） */
  readonly siteName: string;
  /** 选址依据、城墙体选择与防御评估 */
  readonly note: string;
}

/** 基地城墙体方案（逐地图选用地图既有可破坏墙体类型围合基地，全部墙体均可被炸毁） */
export interface BaseWallPlan {
  readonly biome: BiomeId;
  /** 整座瓮城统一使用的可破坏墙体类型（墙段、门楼、角楼、门垛同款） */
  readonly wallId: number;
  /** 选用理由、耐久与破拆定位 */
  readonly note: string;
}

/** 基地防御炮塔运行时状态 */
export interface BaseTurretState {
  /** 炮塔序号（与 BasePlacement.turrets 的 index 对应） */
  readonly index: number;
  /** 当前炮口指向（弧度） */
  angle: number;
  /** 当前锁定目标 id；无有效目标为 null */
  targetId: string | null;
  /** 火控解算剩余时间（秒）：归零且炮口对准后才允许开火 */
  acquireLeft: number;
  /** 距离下一发可开火的剩余射击间隔（秒） */
  cooldownLeft: number;
  /** 当前弹匣 / 弹链剩余弹药（主炮塔 1 发，副炮塔 40 发） */
  ammo: number;
  /** 打空弹匣后的换弹剩余时间（秒）；未在换弹为 0 */
  reloadLeft: number;
  /** 已开火发数（统计） */
  shotsFired: number;
  /** 当前耐久（HP）：归零即被击毁 */
  hp: number;
  /** 耐久上限 */
  readonly maxHp: number;
  /** 是否仍在作战（被击毁后停火、不再被炮弹命中） */
  alive: boolean;
  /** 被击毁时刻（基地战斗时钟，秒）；未毁为 null */
  destroyedAt: number | null;
}

/** 敌方炮弹线段命中某座基地炮塔的结果 */
export interface BaseTurretHit {
  /** 被命中炮塔所属基地 */
  readonly side: BaseSide;
  readonly turretIndex: number;
  /** 命中点在线段上的参数 t ∈ [0, 1] */
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

/** 武器命中基地炮塔的结算结果 */
export interface BaseTurretHitOutcome {
  readonly side: BaseSide;
  readonly turretIndex: number;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly damageTaken: number;
  readonly destroyedNow: boolean;
  readonly hit: HitResult;
}

/** 单方基地运行时状态 */
export interface BaseRuntimeState {
  readonly side: BaseSide;
  hp: number;
  readonly maxHp: number;
  alive: boolean;
  /** 被击毁时刻（基地战斗时钟，秒）；未毁为 null */
  destroyedAt: number | null;
  /** 全部防御炮塔状态（index 0 为主炮塔，其余为副炮塔） */
  readonly turrets: BaseTurretState[];
}

/** 防御炮塔的索敌目标（由整合层把场上坦克投影成纯数据传入） */
export interface BaseTurretTarget {
  readonly id: string;
  readonly side: BaseSide;
  readonly x: number;
  readonly y: number;
  readonly alive: boolean;
}

/** 防御炮塔开火产生的炮弹（直线匀速、撞墙销毁，结构与整合版 ShellState 对齐） */
export interface BaseTurretShot {
  /** 开火基地所属方 */
  readonly ownerSide: BaseSide;
  /** 开火炮塔序号（0 主炮塔，1.. 副炮塔） */
  readonly turretIndex: number;
  readonly weaponId: WeaponKind;
  readonly weapon: WeaponSpec;
  /** 炮口出生位置（格） */
  readonly x: number;
  readonly y: number;
  /** 实际弹道方向（含散布，弧度） */
  readonly angle: number;
  readonly vx: number;
  readonly vy: number;
  /** 已飞行距离（初始 0，由整合层推进） */
  readonly traveled: number;
  /** 最大飞行距离（格） */
  readonly maxDistance: number;
}

/** 基地受到纯伤害后的结算结果 */
export interface BaseDamageOutcome {
  readonly side: BaseSide;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly damageTaken: number;
  /** 本次伤害是否首次把基地打到 0（为 true 时对局立即结束） */
  readonly destroyedNow: boolean;
  /** 结算后的胜者；对局未结束为 null */
  readonly winner: BaseSide | null;
}

/** 武器命中基地的完整结算结果（含穿透与距离衰减明细） */
export interface BaseWeaponHitOutcome extends BaseDamageOutcome {
  readonly hit: HitResult;
}

/** 炮弹线段命中基地核心的结果 */
export interface BaseShellHit {
  /** 被命中的基地归属方 */
  readonly side: BaseSide;
  /** 命中点在线段上的参数 t ∈ [0, 1] */
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

/** 坦克车体与基地核心的碰撞推出结果 */
export interface BaseCollisionResult {
  readonly x: number;
  readonly y: number;
  readonly hit: boolean;
  readonly pushX: number;
  readonly pushY: number;
  /** 发生碰撞的基地归属方；未碰撞为 null */
  readonly side: BaseSide | null;
}

/** 基地选址校验问题 */
export interface BasePlacementIssue {
  readonly side: BaseSide;
  readonly code: string;
  readonly message: string;
}
