/**
 * 基地规格与设计基准（纯数据 + 纯函数）
 *
 * 【新版块定位】
 * - 每方各拥有 1 座基地：基地是坦克的出生与复活地点（基地前方停机坪 = 地图原有出生点），
 *   基地拥有独立耐久；任意一方基地被打爆，对局立即结束，另一方获胜。
 * - 本模块只负责基地自身的规格、选址与纯逻辑；不含美术、渲染、音频与整合版改动。
 *
 * 【设计参考：战斗单位与地图分布】
 * - 底盘：装甲车 HP 800 / 默认 DEF 72 / 5.04 格/s；轻坦 1000 / 108 / 4.59；
 *   中坦 1200 / 144 / 4.04；重坦 1500 / 198 / 3.34；堆甲上限 200mm → DEF 360。
 * - 武器（满穿 / 有效射程 / 装填）：机枪 20×10发/s / 8 格 / 2.5s 换弹；轻炮 95（穿深 160）/ 14 格 / 0.85s；
 *   标准炮 240 / 19 格 / 1.9s；重炮 520 / 13 格 / 2.7s。子弹直线匀速、撞墙即销毁，绝不反弹。
 * - 地图：7 张地图均左右严格镜像，玩家 / 敌方出生点在东西两端（x≈7–8 与 width-7–8，y 居中），
 *   且出生点周边已有岩弧 / 街垒 / 沙袋 / 防爆墩等出生保护工事。
 *
 * 【一、基地加在哪里（选址思路）】
 * 1. 基地核心中心 = 本方出生点向本方底线再退 2.6 格（spawnApronDistance）：
 *    - 让出的原出生点作为基地「前方停机坪」，坦克出生 / 复活仍在原 `map.player` / `map.enemy`，
 *      不改变现有出生坐标、朝向与地图平衡；
 *    - 核心半径 1.5 + 车体碰撞半径 0.78 = 2.28 < 2.6，出生位与核心之间保留 0.32 格净空，
 *      坦克不会卡在基地核心上；
 *    - 平台半径 2.4 完整落在地图边界墙内（核心距边界最近 2.8 格），且与所有墙体保持 ≥5.9 格距离；
 *    - 基地背靠地图边界，正面与两翼由各图既有出生保护工事遮蔽，炮塔只能沿真实视线覆盖
 *      停机坪与翼侧通道——不同地图因此天然拥有不同的防御性格（详见 placement.ts 的选址表）。
 *
 * 【二、基地耐久（HP 3000 / DEF 300）与攻城分工】
 * 根据 balance-lab/REPORT.md 第 9.3 节：基地 HP 6000 → 3000（对应当前 1v1 单挑模式；6 车车库实测下 6000 HP
 * 导致基地几乎打不掉、83% 对局超时）。基地 DEF 300（约等效 166.7mm 均质钢，远高于临时墙体 DEF 175–178；
 * 基地本身仍免疫机枪 / 轻炮），HP 3000（约等于 2.5 辆中坦 1200 HP）。按真实武器公式 evaluateHit 在 0 距离标定
 * （标准炮 / 重炮对基地享有攻城穿深加成：等效防御按 0.75 折算为 225，见 BASE_SIEGE_DEFENSE_SCALE）：
 * - 机枪（穿深 105）：105 / 300 = 0.35 < 0.4 未击穿门槛 → 永远 0 伤害，不能攻城；
 * - 轻炮（穿深 160）：仅 22.2% 伤害效率，21.11 伤害/发，打爆需 143 发（约 121s）→ 几乎无攻城能力；
 * - 标准炮（穿深 178，等效防御 225）：178 / 225 = 0.79 → 65.2% 伤害效率，156.5 伤害/发，
 *   打爆需 20 发（约 36.1s）；有效射程 19 格内满伤，主炮塔射界已缩至 16 格，
 *   16–19 格形成真正安全的反制窗口；
 * - 重炮（穿深 330，等效防御 225）：满穿 520 伤害/发，打爆需 6 发（约 13.5s），但满伤区仅 13 格；
 *   13 格外开始距离衰减，约 23 格之外完全打不动。
 * → 结论：重炮是主攻城锤（必须压进 13 格近距、进入副炮塔射界），标准炮是远程压制 / 攻城主力
 *   （可在主炮塔 16 格射界外安全输出），轻炮与机枪不承担攻城任务，负责掩护、清障与骚扰。
 *
 * 【三、炮塔防御：一主两副共 3 座固定炮塔（架设在城墙塔楼上，可被击毁）】
 * 基地炮塔不止一座：门楼塔顶 1 座「固定式标准炮塔」负责远程正面威慑，前角角楼各 1 座
 * 「固定式速射副炮塔」负责近距门口封锁；三座炮塔独立回转、锁定、装填，并各有独立耐久与防御：
 * 主炮塔 HP 1200 / DEF 300 / 命中半径 1.05（重炮 3 发、标准炮 11 发可毁）；
 * 副炮塔 HP 500 / DEF 180 / 命中半径 0.70（重炮 1 发、标准炮 3 发可拆）；被击毁后立即停火。
 * 炮塔为独立目标：架设的塔墙被炸毁后炮塔仍可作战（失去外围墙体掩护）。
 *
 * 1) 主炮塔（index 0，核心同轴，固定式标准炮）：
 *    - 武器：以标准炮为蓝本（单发 240 伤害 / 穿深 178 / 弹速 34 格/s / 有效射程 19 格），
 *      固定炮座自动供弹改为 2.4s 单发装填（车载为 1.9s），散布 ±0.5°（车载手瞄为 ±0.2°），
 *      满穿持续 DPS = 240 / 2.4 = 100；自动火控不计算提前量，弹道仍是直线匀速、撞墙即销毁。
 *    - 防御范围（交战半径）：16 格（根据 balance-lab/REPORT.md 第 9.3 节由 18 格下调）。
 *      · 小于标准炮 19 格有效射程 3 格 → 标准炮可在 16–19 格「反制窗口」安全轰击基地；
 *      · 大于重炮满伤区 13 格、轻炮 14 格 → 重炮 / 轻炮想打满伤害必须进入炮塔射界；
 *      · 大于机枪 8 格，且机枪对基地 0 伤害 → 机枪车无法威胁基地或炮塔；
 *      · 射界与炮弹同受墙体遮挡（raycastBulletWallDistance）：隔墙不索敌、不穿墙开火；
 *        草丛 / 灌木 / 树林不挡炮弹，因此也不挡炮塔索敌（与地图「炮弹可穿林直射」口径一致）。
 *    - 回转 55°/s（慢于中坦标准炮塔 71°/s，快于重坦主炮 28°/s），锁定 0.6s、对准容差 2°：
 *      快速轻车贴近绕圈（如 2.5 格半径 5 格/s ≈ 115°/s）无法被持续跟踪；横向高速穿越可让无提前量炮弹落空。
 *    - 对默认底盘（DEF 72 / 108 / 144）满穿 240/发，对重坦（DEF 198）为 199.6/发：击毁需 4 / 5 / 5 / 8 发
 *      （持续暴露约 7.2 / 9.6 / 9.6 / 16.8s）；重坦堆甲到 200mm（DEF 360）后降为 37.8/发，
 *      需 40 发（约 93.6s）——重甲强攻有明确回报。
 *
 * 2) 副炮塔 ×2（index 1 / 2，平台两侧 localX=1.4、localY=±3.9，固定式速射机枪）：
 *    - 武器：以机枪为蓝本（单发 20 伤害 / 穿深 105 / 弹速 30 格/s / 有效射程 8 格），
 *      固定炮座改为 40 发弹链 + 2.2s 换弹（循环 39×0.1+2.2 = 6.1s，持续 6.56 发/s），
 *      散布 ±1.5°（车载机枪 ±2.4°），满穿持续 DPS ≈ 131。
 *    - 防御范围（交战半径）：11 格，形成「外 16 格主炮 + 内 11 格双联近防」双层火力：
 *      · 8 格内满伤：对装甲车 131 DPS/座、轻坦约 125 DPS/座，快速轻车冲门会被瞬间撕碎；
 *      · 8–11 格受距离衰减，11 格外不索敌；中坦（DEF 144）约 72 DPS/座，重坦（DEF 198）约 29 DPS/座；
 *      · 11 格以外机枪穿深衰减后打不穿重坦，重甲强攻几乎无视副炮塔，只承受主炮塔 100 DPS。
 *    - 回转 120°/s（快于任何车载炮塔），锁定 0.35s、对准容差 3°，负责贴身近防与补刀；
 *      炮口偏移 1.0 格、美术缩放 0.62（与美术副塔模型同比例）。
 *    - 两座副炮塔分别位于平台上下两侧，经城门形成交叉射界：主炮塔封正面 ±20°–24° 走廊，
 *      副炮塔覆盖门洞两翼与门口 11 格内区域。
 *
 * 【四、基地城墙体（大型可破坏瓮城，逐图选用既有可破坏墙体类型，详见 walls.ts）】
 * - 每座基地由大型瓮城包围：后墙 u=-8.0（分 4 段）+ 左右侧墙 v=±9.6（各分 3 段）+ 前角斜墙
 *   + 门楼塔 (8.0, 0) 半径 1.8 + 门垛 (8.0, ±6.4) + 前角角楼 (5.0, ±9.6) 半径 1.3；
 *   门楼两侧各留 3.4 格净宽侧门；城内净空约 13.4 × 18 格，BASE_PARKING_SLOTS 一排 5 个车位
 *   可同时停放 5 辆重坦（车体碰撞圆与车体绘制均不碰墙、不碰核心）。
 * - 基地城墙是「阵营专属特殊墙 + 可破坏墙」：每段墙带 ownerSide 标记，只阻挡敌方、不挡己方；
 *   每段墙 / 每座塔按墙体类型拥有独立 HP 与 DEF（砖墙 DEF 178 / HP 520、冰壁 DEF 60 / HP 110、
 *   钢墙 DEF 178 / HP 1000），任意武器命中都有 >0 伤害——砖墙轻炮 7 发 / 标准炮 3 发 / 重炮 1 发、
 *   钢墙轻炮 13 发 / 标准炮 5 发 / 重炮 2 发、冰壁机枪 6 发 / 轻炮 2 发 / 标准炮 1 发即可破拆，
 *   被 evaluateHit 打到 0 即炸毁并从有效地图移除——破口对车体 / 炮弹 / 视线全部放行；
 *   全部基地墙体均为可破坏类型，且不选用岩石山体墙 / 堡垒承重墙（战略级超高耐久留给地图骨架）。
 * - 平衡：进攻方既可正面拆炮塔（重炮 3 发主塔 / 1 发副塔），也可炸开侧墙一段（砖 1 发重炮、
 *   钢 2 发重炮）打开射击缺口或让坦克从破口突入；守方可依托 5 车位城内集结与三座炮塔交叉火力反制。
 * - 基地选址无法容纳瓮城时（自定义地图贴边出生），基地系统自动停用。
 *
 * 【五、规则】
 * - 基地存活才可出生 / 复活；阵亡后 4s 在己方基地前方停机坪满状态重生（沿用整合版 RESPAWN_DELAY）。
 * - 任意一方基地 HP 归零：该方基地被毁、炮塔停火、不再允许重生，对局立即结束，另一方获胜；
 *   对局结束后后续伤害与炮塔开火一律忽略。
 */

import { WEAPON_CATALOG } from '../weapons/catalog';
import {
  evaluateHit,
  evaluateKill,
  maxFlightDistance,
  weaponCycleDuration,
} from '../weapons/formulas';
import type { HitResult, KillEvaluation, WeaponSpec } from '../weapons/types';
import type { BaseSide, BaseSpec, BaseTurretMountSpec, BaseTurretSpec } from './types';

/** 双方固定顺序：玩家（西侧）→ 敌方（东侧） */
export const BASE_SIDES: readonly BaseSide[] = ['player', 'enemy'];

/** 取另一方 */
export function otherBaseSide(side: BaseSide): BaseSide {
  return side === 'player' ? 'enemy' : 'player';
}

/** 基地统一规格（七张地图、双方完全一致，仅选址随地图变化） */
export const BASE_SPEC: BaseSpec = Object.freeze({
  /** 根据 balance-lab/REPORT.md 第 9.3 节：6 车车库实测 6000 HP 几乎打不掉（83% 超时），1v1 下调为 3000 */
  maxHp: 3000,
  defense: 300,
  coreRadius: 1.5,
  footprintRadius: 2.4,
  spawnApronDistance: 2.6,
  respawnDelay: 4,
});

/**
 * 按模式缩放的基地规格（根据 balance-lab/REPORT.md 第 9.3 / 9.5 节建议）：
 * 1v1 → 3000 HP（与当前游戏本体 1v1 单挑的 BASE_SPEC 一致）/ 2v2 → 4200 / 3v3 → 4800。
 * 进攻方人数越多基地 HP 越高，但人均攻城压力随人数上升而下降，避免团队 / 车库模式必然拖到超时；
 * 3v3 由 5400 下调至 4800（9.5 P1-2 条件项：伤害差调速后平局率仍偏高时前移爆破节奏）。
 */
export const BASE_MODE_HP: Readonly<Record<1 | 2 | 3, number>> = Object.freeze({ 1: 3000, 2: 4200, 3: 4800 });

/** 取指定模式（每方玩家数 1/2/3）对应的基地规格；未知人数按 1v1 处理 */
export function baseSpecForMode(teamSize: number): BaseSpec {
  const n = Math.min(3, Math.max(1, Math.round(teamSize))) as 1 | 2 | 3;
  const maxHp = BASE_MODE_HP[n];
  return maxHp === BASE_SPEC.maxHp ? BASE_SPEC : Object.freeze({ ...BASE_SPEC, maxHp });
}

/**
 * 【总攻阶段（基地过载）】对局节奏再设计：
 * - 对局进行到 BASE_ASSAULT_PHASE_TIME 秒起，双方基地同时进入过载：
 *   1) 全部防御炮塔停机（不再索敌 / 开火），攻城窗口打开；
 *   2) 重型火炮（标准炮 / 重炮）对基地的等效防御再按 0.5 折算（225 → 112.5），攻城伤害约 ×1.5；
 *   3) 基地核心熔毁采用「累计基地伤害差调速」（根据 balance-lab/REPORT.md 第 9.5 节 P1-2）：
 *      · 累计对敌方基地造成伤害更多（自身基地承伤更少）的领先方每秒熔毁 maxHp × 1.0%（满血约 100s）；
 *      · 落后的另一方每秒熔毁 maxHp × 1.5%（满血约 66.7s），先于领先方爆炸；
 *      · 双方累计基地伤害完全相同时，双方均按基准 1.25% /s 同步熔毁（满血 80s）；
 *      150s 总攻 → 最迟 230s 基地爆炸，早于 240s / 300s 对局上限；同帧双毁时累计基地伤害更高的一方获胜，
 *      完全相同则再比较双方剩余战力（调用方传入 tieBreakStrength），战力更高者胜、仍相同才判平局；
 * - 目的：基地模式不再以 300s 超时平局收尾，而是有明确「对线 → 总攻 → 基地爆炸」节奏；
 *   3v3 车库模式下防守方在基地复活、进攻方补车需横穿整张地图，纯靠直冲难以破门，
 *   过载熔毁让双方前期积累的基地伤害直接决定总攻阶段的爆炸顺序（伤害领先方熔毁更慢，打破同帧平局）。
 */
export const BASE_ASSAULT_PHASE_TIME = 150;

/** 过载阶段双方累计基地伤害完全相同时的基准熔毁速率（1.25% /s → 满血 80s 熔毁） */
export const BASE_OVERLOAD_MELT_RATE = 0.0125;

/** 累计基地伤害领先方（对敌方基地伤害更多）的熔毁速率（1.0% /s → 满血约 100s） */
export const BASE_OVERLOAD_MELT_RATE_LEAD = 0.01;

/** 累计基地伤害落后方的熔毁速率（1.5% /s → 满血约 66.7s，先于领先方爆炸） */
export const BASE_OVERLOAD_MELT_RATE_TRAIL = 0.015;

/** 过载阶段重型火炮对基地等效防御的再折算比例 */
export const BASE_OVERLOAD_DEFENSE_SCALE = 0.5;

/** 给定对局时刻是否处于总攻阶段（过载） */
export function baseInAssaultPhase(simTime: number, assaultPhaseTime: number = BASE_ASSAULT_PHASE_TIME): boolean {
  return Number.isFinite(simTime) && simTime >= assaultPhaseTime;
}

/** 过载阶段某基地每秒熔毁的 HP（默认按基准速率；可传入按伤害差调速后的单方速率） */
export function baseOverloadMeltPerSec(
  spec: BaseSpec = BASE_SPEC,
  rate: number = BASE_OVERLOAD_MELT_RATE,
): number {
  return spec.maxHp * rate;
}

/** 双方过载熔毁速率（每秒最大 HP 比例） */
export interface BaseOverloadMeltRates {
  readonly player: number;
  readonly enemy: number;
}

/**
 * 按累计基地伤害差计算双方熔毁速率：
 * - damageTaken[side] 为该方基地累计承受的伤害（越低 = 该方对敌方基地打得更狠 = 领先）；
 * - 领先方 1.0% /s、落后方 1.5% /s，累计伤害完全相同时双方 1.25% /s；
 * - 同帧双毁的最终判定仍由 BaseBattle 按累计基地伤害比较（伤害更高者胜，完全相同判平局）。
 */
export function baseOverloadMeltRatesFor(damageTaken: {
  readonly player: number;
  readonly enemy: number;
}): BaseOverloadMeltRates {
  const player = Math.max(0, Number.isFinite(damageTaken.player) ? damageTaken.player : 0);
  const enemy = Math.max(0, Number.isFinite(damageTaken.enemy) ? damageTaken.enemy : 0);
  const diff = enemy - player;
  if (diff > 1e-9) {
    return { player: BASE_OVERLOAD_MELT_RATE_LEAD, enemy: BASE_OVERLOAD_MELT_RATE_TRAIL };
  }
  if (diff < -1e-9) {
    return { player: BASE_OVERLOAD_MELT_RATE_TRAIL, enemy: BASE_OVERLOAD_MELT_RATE_LEAD };
  }
  return { player: BASE_OVERLOAD_MELT_RATE, enemy: BASE_OVERLOAD_MELT_RATE };
}

/**
 * 攻城穿深加成（根据 balance-lab/REPORT.md 第 9.3 节）：
 * 标准炮 / 重炮对基地的等效防御按 0.75 折算（DEF 300 → 225），提高重型火炮的攻城效率；
 * 机枪 / 轻炮不享受该加成，继续不承担攻城任务。
 * 总攻阶段（overloaded = true）重型火炮再按 BASE_OVERLOAD_DEFENSE_SCALE 折算（225 → 112.5）。
 */
export const BASE_SIEGE_DEFENSE_SCALE = 0.75;

/** 享受攻城穿深加成的重型火炮武器 ID（标准炮 / 重炮） */
export const BASE_SIEGE_WEAPON_IDS: readonly string[] = ['standard-cannon', 'heavy-cannon'];

/** 某武器攻击基地时使用的等效防御值（重炮 / 标准炮按攻城加成折算，过载阶段再折算；轻武器保持原值） */
export function effectiveBaseDefenseFor(
  weapon: WeaponSpec,
  spec: BaseSpec = BASE_SPEC,
  overloaded = false,
): number {
  if (!BASE_SIEGE_WEAPON_IDS.includes(weapon.id)) return spec.defense;
  const scale = overloaded ? BASE_SIEGE_DEFENSE_SCALE * BASE_OVERLOAD_DEFENSE_SCALE : BASE_SIEGE_DEFENSE_SCALE;
  return spec.defense * scale;
}

const standardCannon = WEAPON_CATALOG['standard-cannon'];

/**
 * 基地防御炮塔武器：固定式标准炮（沿用标准炮的伤害 / 穿深 / 弹速 / 有效射程，
 * 仅覆盖固定炮座的火控参数：2.4s 单发装填、±0.5° 散布）。
 */
export const BASE_TURRET_WEAPON: WeaponSpec = Object.freeze({
  ...standardCannon,
  name: '固定式标准炮',
  fireInterval: 2.4,
  magazineSize: 1,
  reloadTime: 2.4,
  spreadDeg: 0.5,
});

/**
 * 基地瓮城几何（局部坐标：u 沿基地正面向敌方，v 沿地图纵向，原点 = 基地核心中心；单位格）
 * - 城内净空约 13.4 × 18 格：可在 u=3.0 一排停放 5 辆重坦（见 BASE_PARKING_SLOTS）；
 * - 后墙 u=-8.0（分 4 段）、侧墙 v=±9.6（各分 3 段）、前角斜墙 (5.0,±9.6)→(8.0,±6.4)；
 * - 门楼塔位于 (8.0, 0)、半径 1.8，两侧各留 3.4 格净宽侧门（门垛 (8.0,±6.4) 半径 1.2）；
 * - 前角角楼 (5.0, ±9.6) 半径 1.3 承载两座副炮塔，门楼塔承载主炮塔。
 */
export const BASE_WALL_GEOMETRY = Object.freeze({
  /** 侧墙到基地中轴的距离 */
  halfWidth: 9.6,
  /** 后墙相对基地核心的纵向位置（核心后方 8 格） */
  backU: -8.0,
  /** 前角斜墙起点（侧墙前端） */
  frontCornerU: 5.0,
  /** 门楼 / 侧门所在纵向位置（核心前方 8 格） */
  gateU: 8.0,
  /** 门垛到中轴的距离 */
  gatePostV: 6.4,
  /** 门楼塔半径（承载主炮塔） */
  gateTowerRadius: 1.8,
  /** 门垛半径 */
  gatePostRadius: 1.2,
  /** 前角角楼半径（承载副炮塔） */
  cornerPostRadius: 1.3,
  /** 城墙厚度 */
  thickness: 1.2,
});

/** 城内 5 个标准停车位（相对基地核心的局部坐标 u/v，单位格；一排横向并列，可同时容纳 5 辆重坦） */
export const BASE_PARKING_SLOTS: readonly { readonly u: number; readonly v: number }[] = Object.freeze([
  Object.freeze({ u: 3.0, v: -6.4 }),
  Object.freeze({ u: 3.0, v: -3.2 }),
  Object.freeze({ u: 3.0, v: 0 }),
  Object.freeze({ u: 3.0, v: 3.2 }),
  Object.freeze({ u: 3.0, v: 6.4 }),
]);

/** 基地主炮塔规格（固定式标准炮塔，架设在门楼塔上，防御范围 16 格，可被击毁） */
export const BASE_TURRET_SPEC: BaseTurretSpec = Object.freeze({
  id: 'base-defense-turret',
  name: '固定式标准炮塔',
  weapon: BASE_TURRET_WEAPON,
  engagementRange: 16,
  traverseSpeedDegPerSec: 55,
  acquireTime: 0.6,
  fireToleranceDeg: 2,
  muzzleOffset: 1.6,
  maxHp: 1200,
  defense: 300,
  hitRadius: 1.05,
});

const machineGun = WEAPON_CATALOG['machine-gun'];

/**
 * 副炮塔武器：固定式速射机枪（沿用机枪的伤害 / 穿深 / 弹速 / 有效射程，
 * 覆盖固定炮座火控：40 发弹链、2.2s 换弹、±1.5° 散布）。
 */
export const BASE_SECONDARY_TURRET_WEAPON: WeaponSpec = Object.freeze({
  ...machineGun,
  name: '固定式速射机枪',
  fireInterval: 0.1,
  magazineSize: 40,
  reloadTime: 2.2,
  spreadDeg: 1.5,
});

/** 基地副炮塔规格（固定式速射副炮塔 ×2，架设在前角角楼上，近防门口，防御范围 11 格，可被击毁） */
export const BASE_SECONDARY_TURRET_SPEC: BaseTurretSpec = Object.freeze({
  id: 'base-defense-secondary-turret',
  name: '固定式速射副炮塔',
  weapon: BASE_SECONDARY_TURRET_WEAPON,
  engagementRange: 11,
  traverseSpeedDegPerSec: 120,
  acquireTime: 0.35,
  fireToleranceDeg: 3,
  muzzleOffset: 1.0,
  maxHp: 500,
  defense: 180,
  hitRadius: 0.7,
});

/**
 * 基地防御炮塔布局（一主两副共 3 座，全部架设在城墙塔楼上，可被击毁）：
 * - index 0 主炮塔：门楼塔顶 (localX = gateU = 8.0, localY = 0)，固定式标准炮，射界 16 格；
 * - index 1 / 2 副炮塔：前角角楼顶 (localX = frontCornerU = 5.0, localY = ±halfWidth = ±9.6)，
 *   固定式速射机枪，射界 11 格；
 *   localX 沿基地正面（朝敌方）方向，localY 沿地图纵向（两座副塔上下对称）。
 */
export const BASE_TURRET_LAYOUT: readonly BaseTurretMountSpec[] = Object.freeze([
  Object.freeze({
    index: 0,
    role: 'main' as const,
    spec: BASE_TURRET_SPEC,
    localX: BASE_WALL_GEOMETRY.gateU,
    localY: 0,
    artScale: 1,
  }),
  Object.freeze({
    index: 1,
    role: 'secondary' as const,
    spec: BASE_SECONDARY_TURRET_SPEC,
    localX: BASE_WALL_GEOMETRY.frontCornerU,
    localY: -BASE_WALL_GEOMETRY.halfWidth,
    artScale: 0.62,
  }),
  Object.freeze({
    index: 2,
    role: 'secondary' as const,
    spec: BASE_SECONDARY_TURRET_SPEC,
    localX: BASE_WALL_GEOMETRY.frontCornerU,
    localY: BASE_WALL_GEOMETRY.halfWidth,
    artScale: 0.62,
  }),
]);

/** 防御炮塔弹匣循环周期（秒）；单发主炮塔等于 reloadTime = 2.4s，副炮塔为 40 发弹链循环 6.1s */
export function baseTurretCycleSeconds(turretSpec: BaseTurretSpec = BASE_TURRET_SPEC): number {
  return weaponCycleDuration(turretSpec.weapon);
}

/** 防御炮塔满穿持续 DPS（理想条件：距离 0、目标无防护） */
export function baseTurretFullPenDps(turretSpec: BaseTurretSpec = BASE_TURRET_SPEC): number {
  const cycle = baseTurretCycleSeconds(turretSpec);
  return cycle > 0 ? turretSpec.weapon.damage / cycle : 0;
}

/** 用指定武器在指定直线距离命中基地的完整结算（复用武器域 evaluateHit；重型火炮按攻城加成折算等效防御，过载阶段再折算） */
export function evaluateWeaponAgainstBase(
  weapon: WeaponSpec,
  distance = 0,
  spec: BaseSpec = BASE_SPEC,
  overloaded = false,
): HitResult {
  return evaluateHit(weapon, effectiveBaseDefenseFor(weapon, spec, overloaded), { distance });
}

/**
 * 某武器能对基地造成大于 0 伤害的最远直线距离（格）。
 * 在 0 距离都打不穿（伤害为 0）时返回 null，表示该武器永久无法攻城。
 */
export function baseSiegeRange(weapon: WeaponSpec, spec: BaseSpec = BASE_SPEC, overloaded = false): number | null {
  if (evaluateWeaponAgainstBase(weapon, 0, spec, overloaded).damage <= 0) return null;
  const maxD = maxFlightDistance(weapon);
  if (evaluateWeaponAgainstBase(weapon, maxD, spec, overloaded).damage > 0) return maxD;

  let lo = 0;
  let hi = maxD;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (evaluateWeaponAgainstBase(weapon, mid, spec, overloaded).damage > 0) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** 某武器在指定距离击毁基地所需发数与耗时（复用武器域 evaluateKill；与 evaluateWeaponAgainstBase 同口径） */
export function baseKillEvaluation(
  weapon: WeaponSpec,
  distance = 0,
  spec: BaseSpec = BASE_SPEC,
  overloaded = false,
): KillEvaluation {
  return evaluateKill(weapon, effectiveBaseDefenseFor(weapon, spec, overloaded), { distance, targetHp: spec.maxHp });
}

/** 基地防御炮塔命中某防御值坦克的完整结算（复用武器域 evaluateHit） */
export function evaluateBaseTurretHit(
  targetDefense: number,
  distance = 0,
  turretSpec: BaseTurretSpec = BASE_TURRET_SPEC,
): HitResult {
  return evaluateHit(turretSpec.weapon, targetDefense, { distance });
}

/** 基地防御炮塔击毁某耐久 / 防御坦克所需的发数与耗时（复用武器域 evaluateKill） */
export function baseTurretKillEvaluation(
  targetDefense: number,
  targetHp: number,
  distance = 0,
  turretSpec: BaseTurretSpec = BASE_TURRET_SPEC,
): KillEvaluation {
  return evaluateKill(turretSpec.weapon, targetDefense, { distance, targetHp });
}
