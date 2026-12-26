/**
 * 基地受击与爆炸美术建模层（纯数据 / 纯函数，零 DOM、零外部资产依赖）
 *
 * 为基地（我方 / 敌方）的「被命中 → 阶段受损 → 摧毁爆炸」全链路建立可烘焙、可预览、可自动化校验的美术规格：
 *
 * 1. 受击爆点贴图（128 母版 → 512 @4×，锚点 (64, 64)，安全半径 60 = 1.5 格 = 核心半径）：
 *    - penetrate 击穿：白热弹着点 + 11 尖锯齿爆闪 + 四段破甲环 + 八段外圈刻度弧 + 陶瓷装甲瓣 / 机械破片 +
 *      警戒环斜纹残片 + 熔融火花 + 阵营色反应堆能量外泄弧；
 *    - deflect 未击穿 / 跳弹：冷白钢蓝闪点 + 反向弹开火花束 + 八段护盾涟漪双环（呼应八角基座与八片装甲瓣）+
 *      少量陶瓷碎屑，冷色语义与击穿的暖色一眼可分；
 *    - 按阵营各烘焙一张（player / enemy），阵营色只用于反应堆外泄弧与警戒环残片。
 * 2. 炮塔被毁爆点贴图（128 母版 → 512 @4×）：紧凑火球 + 飞出的八角切面炮房顶盖 + 齿环弧段 + 破片 + 烟团。
 * 3. 受损阶段跃迁（程序化，不烘焙）：基地 HP 跨过 70% / 40% / 15% 档位时触发装甲崩落、八段冲击环、
 *    烟团、余烬与阵营色电弧；三档（受损 / 重创 / 濒毁）强度逐级递进。
 * 4. 受损持续表现（程序化，不烘焙）：按当前档位持续冒出上升烟团、余烬与（重创起）阵营色电弧。
 * 5. 基地摧毁爆炸（8 帧翻转书 + 焦痕）：512 × 512 / 帧，4 × 2 图集 2048 × 1024，0.13 s / 帧，总 1.04 s，
 *    锚点 (256, 256)，最大半径 240 px（= 6 格，与战场殉爆波及范围同尺度）；按阵营各烘焙一张图集，
 *    阵营色用于反应堆过载四段能量环；另配一张 512 × 512 永久殉爆焦痕贴花。
 * 6. 受击反馈规则（BASE_FX_FEEDBACK）：爆点 / 炮塔殉爆 / 阶段跃迁 / 爆炸的存活时间与镜头震动幅度，
 *    全部为纯数据与纯函数，供控制器与渲染层直接读取，可在 Node 中测试。
 *
 * 美术方向【精密沙盘 · 基地战损】：
 * - 与基地 / 坦克受击贴图同源：实色填充 + 内倒角高光 + 深缝描边，只有辉光、烟、余烬与焦痕用径向渐变；
 * - 击穿 = 暖色（白热 → 亮黄 → 琥珀 → 橙 → 深橙），未击穿 = 冷色（白 → 钢蓝 → 深蓝），与 hitArt 语义一致；
 * - 基地专属语言：八段式环（呼应八角基座 / 八片装甲瓣）、四段反应堆能量弧、陶瓷装甲瓣与警戒斜纹残片。
 */

import { BASE_SPEC } from '../base';
import type { BaseSide } from '../base';
import type { BaseDamageLevel } from '../baseArt/baseArtModel';

export type BaseFxVec2 = readonly [number, number];
export type BaseFxHitKind = 'penetrate' | 'deflect';
export type BaseFxHitSpriteKey =
  | 'hit-penetrate-player'
  | 'hit-penetrate-enemy'
  | 'hit-deflect-player'
  | 'hit-deflect-enemy';
export type BaseFxSpriteKey = BaseFxHitSpriteKey | 'turret-burst';
export type BaseFxBreachLevel = 1 | 2 | 3;

/* ───────────────────────── 母版与换算常量 ───────────────────────── */

/** 基地美术每格像素（与 BASE_ART_PX_PER_CELL 同口径：1 母版 px = 1/40 格） */
export const BASE_FX_PX_PER_CELL = 40;
/** 受击爆点 / 炮塔殉爆贴图母版边长（px） */
export const BASE_FX_MASTER_SIZE = 128;
/** 母版锚点：受击点 / 爆心 */
export const BASE_FX_ANCHOR: BaseFxVec2 = [64, 64];
/** 烘焙贴图默认边长（4× 母版） */
export const BASE_FX_TEXTURE_SIZE = 512;
export const BASE_FX_TEXTURE_SCALE = BASE_FX_TEXTURE_SIZE / BASE_FX_MASTER_SIZE;
/** 母版安全半径（px）：所有图元落在该半径内，= 1.5 格 = 基地核心半径 */
export const BASE_FX_SAFE_RADIUS = 60;

/** 基地核心半径（母版 px）与平台外缘半径（母版 px）：与 src/base 规格同口径 */
export const BASE_FX_CORE_RADIUS_PX = BASE_SPEC.coreRadius * BASE_FX_PX_PER_CELL;
export const BASE_FX_FOOTPRINT_RADIUS_PX = BASE_SPEC.footprintRadius * BASE_FX_PX_PER_CELL;

/* ───────────────────────── 调色（与基地 / 坦克受击精密沙盘色系一致） ───────────────────────── */

export const BASE_FX_PALETTE = {
  /** 精密沙盘共用材质色（与 BASE_ART_PALETTE / HIT_ART_PALETTE 同值） */
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /** 击穿 / 爆炸（暖色：白热 → 亮黄 → 琥珀 → 橙 → 深橙） */
  coreHot: '#FFFFFF',
  fireWhite: '#FFFBE6',
  flash: '#FEF9C3',
  fireCore: '#FFE27A',
  fireLight: '#FDE68A',
  fireHot: '#FFC24A',
  fireMid: '#FBBF24',
  fire: '#FB923C',
  fireDeep: '#EA580C',
  emberDark: '#9A3412',
  ember: '#F97316',
  /** 未击穿 / 跳弹（冷色：白 → 钢蓝 → 深蓝） */
  deflectCore: '#FFFFFF',
  deflectLight: '#E0F2FE',
  deflect: '#93C5FD',
  deflectDeep: '#1D4ED8',
  /** 烟尘与焦痕 */
  smokeLight: '#3B4A61',
  smoke: '#334155',
  smokeDeep: '#1E293B',
  scorch: '#100D0D',
  char: '#1B1512',
  /** 阵营识别色（与 BASE_ART_FACTIONS 完全一致） */
  player: '#38BDF8',
  playerLight: '#7DD3FC',
  playerDeep: '#0C4A6E',
  enemy: '#FB7185',
  enemyLight: '#FDA4AF',
  enemyDeep: '#881337',
} as const;

export interface BaseFxFaction {
  readonly side: BaseSide;
  readonly label: string;
  readonly accent: string;
  readonly accentLight: string;
  readonly accentDeep: string;
}

export const BASE_FX_FACTIONS: Readonly<Record<BaseSide, BaseFxFaction>> = {
  player: {
    side: 'player',
    label: '我方基地',
    accent: BASE_FX_PALETTE.player,
    accentLight: BASE_FX_PALETTE.playerLight,
    accentDeep: BASE_FX_PALETTE.playerDeep,
  },
  enemy: {
    side: 'enemy',
    label: '敌方基地',
    accent: BASE_FX_PALETTE.enemy,
    accentLight: BASE_FX_PALETTE.enemyLight,
    accentDeep: BASE_FX_PALETTE.enemyDeep,
  },
};

/* ───────────────────────── 受击爆点模型 ───────────────────────── */

export interface BaseHitImpactModel {
  readonly kind: BaseFxHitKind;
  readonly label: string;
  readonly nameEn: string;
  /** 语义色（击穿暖橙 / 未击穿冷蓝） */
  readonly accent: string;
  /** 爆闪核心半径（母版 px） */
  readonly coreRadius: number;
  /** 锯齿爆闪尖角数 */
  readonly spikes: number;
  /** 锯齿爆闪外 / 内半径（母版 px） */
  readonly burstOuter: number;
  readonly burstInner: number;
  /** 主环（破甲环 / 护盾涟漪）半径、段数、单段张角、线宽 */
  readonly ringRadius: number;
  readonly ringSegments: number;
  readonly ringSpanDeg: number;
  readonly ringWidth: number;
  /** 外圈刻度弧（八段）半径、段数、单段张角、线宽 */
  readonly outerRingRadius: number;
  readonly outerRingSegments: number;
  readonly outerRingSpanDeg: number;
  readonly outerRingWidth: number;
  /** 装甲 / 机械破片数量（含 2 块阵营色警戒斜纹残片） */
  readonly shards: number;
  /** 火花数量 */
  readonly sparks: number;
  /** 阵营色反应堆能量外泄弧数量（击穿 > 0，未击穿 0） */
  readonly energyArcs: number;
  readonly designNote: string;
}

export const BASE_HIT_IMPACTS: Readonly<Record<BaseFxHitKind, BaseHitImpactModel>> = {
  penetrate: {
    kind: 'penetrate',
    label: '击穿基地核心',
    nameEn: 'CORE PENETRATED',
    accent: '#FB923C',
    coreRadius: 13,
    spikes: 11,
    burstOuter: 33,
    burstInner: 13,
    ringRadius: 43,
    ringSegments: 4,
    ringSpanDeg: 58,
    ringWidth: 5.4,
    outerRingRadius: 53,
    outerRingSegments: 8,
    outerRingSpanDeg: 22,
    outerRingWidth: 2.4,
    shards: 8,
    sparks: 14,
    energyArcs: 3,
    designNote:
      '炮弹击穿基地核心：白热弹着点 + 11 尖锯齿爆闪 + 四段破甲环 + 八段外圈刻度弧（呼应八角基座）+ 陶瓷装甲瓣 / 机械蓝灰 / 阵营色警戒斜纹破片 + 熔融火花 + 阵营色反应堆能量外泄弧，暖色表示有效伤害。',
  },
  deflect: {
    kind: 'deflect',
    label: '基地装甲偏转',
    nameEn: 'ARMOR DEFLECTED',
    accent: '#93C5FD',
    coreRadius: 9,
    spikes: 7,
    burstOuter: 23,
    burstInner: 10,
    ringRadius: 45,
    ringSegments: 8,
    ringSpanDeg: 31,
    ringWidth: 4.2,
    outerRingRadius: 54,
    outerRingSegments: 8,
    outerRingSpanDeg: 14,
    outerRingWidth: 1.8,
    shards: 3,
    sparks: 10,
    energyArcs: 0,
    designNote:
      '穿深不足被基地高防装甲挡下：冷白钢蓝闪点 + 朝入射反向拉长的弹开火花束 + 八段护盾涟漪双环（呼应八角基座与八片装甲瓣）+ 少量陶瓷碎屑，冷色表示 0 伤害。',
  },
};

export const BASE_HIT_KIND_ORDER: readonly BaseFxHitKind[] = ['penetrate', 'deflect'];

/* ───────────────────────── 炮塔被毁爆点模型 ───────────────────────── */

export interface BaseTurretBurstModel {
  readonly key: 'turret-burst';
  readonly file: string;
  readonly label: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly coreRadius: number;
  readonly spikes: number;
  readonly burstOuter: number;
  readonly burstInner: number;
  /** 火球半径（母版 px） */
  readonly fireballRadius: number;
  /** 冲击环半径 / 段数 / 单段张角 / 线宽 */
  readonly ringRadius: number;
  readonly ringSegments: number;
  readonly ringSpanDeg: number;
  readonly ringWidth: number;
  readonly shards: number;
  readonly sparks: number;
  readonly smokePuffs: number;
  /** 存活时间（秒） */
  readonly life: number;
  readonly designNote: string;
}

export const BASE_TURRET_BURST: BaseTurretBurstModel = {
  key: 'turret-burst',
  file: 'base-turret-burst.png',
  label: '炮塔被摧毁',
  nameEn: 'TURRET DESTROYED',
  accent: '#FB923C',
  coreRadius: 12,
  spikes: 9,
  burstOuter: 30,
  burstInner: 12,
  fireballRadius: 23,
  ringRadius: 46,
  ringSegments: 8,
  ringSpanDeg: 20,
  ringWidth: 2.6,
  shards: 8,
  sparks: 13,
  smokePuffs: 4,
  life: 0.62,
  designNote:
    '防御炮塔被摧毁：紧凑火球 + 飞出的八角切面炮房顶盖（陶瓷装甲 + 机械蓝灰 + 深缝）+ 齿环弧段碎片 + 切角陶瓷 / 机械 / 警戒斜纹破片 + 火星 + 烟团。',
};

/* ───────────────────────── 受损阶段跃迁模型 ───────────────────────── */

export interface BaseBreachModel {
  readonly level: BaseFxBreachLevel;
  readonly key: 'damaged' | 'crippled' | 'critical';
  readonly label: string;
  readonly nameEn: string;
  /** 八段冲击环最大半径（母版 px，40 px/格） */
  readonly shockRadius: number;
  /** 闪光半径（母版 px） */
  readonly flashRadius: number;
  /** 崩落的装甲大块数量 */
  readonly chunks: number;
  /** 破片数量 */
  readonly shards: number;
  /** 烟团数量 */
  readonly smokePuffs: number;
  /** 余烬 / 火星数量 */
  readonly embers: number;
  /** 阵营色电弧数量 */
  readonly arcs: number;
  /** 持续时间（秒） */
  readonly life: number;
  /** 镜头震动幅度（px） */
  readonly shake: number;
  readonly designNote: string;
}

export const BASE_BREACH_STATES: Readonly<Record<BaseFxBreachLevel, BaseBreachModel>> = {
  1: {
    level: 1,
    key: 'damaged',
    label: '受损跃迁',
    nameEn: 'BREACH · DAMAGED',
    shockRadius: 106,
    flashRadius: 46,
    chunks: 3,
    shards: 8,
    smokePuffs: 5,
    embers: 10,
    arcs: 1,
    life: 0.8,
    shake: 5.0,
    designNote: 'HP 跌破 70% 进入受损档：少量装甲碎块崩落、一圈八段冲击环、5 团烟尘与 10 颗余烬，1 道反应堆电弧外泄。',
  },
  2: {
    level: 2,
    key: 'crippled',
    label: '重创跃迁',
    nameEn: 'BREACH · CRIPPLED',
    shockRadius: 126,
    flashRadius: 58,
    chunks: 5,
    shards: 12,
    smokePuffs: 7,
    embers: 16,
    arcs: 2,
    life: 0.95,
    shake: 7.0,
    designNote: 'HP 跌破 40% 进入重创档：5 块装甲瓣崩落、更大冲击环与闪光、更浓烟尘与 16 颗余烬、2 道反应堆电弧。',
  },
  3: {
    level: 3,
    key: 'critical',
    label: '濒毁跃迁',
    nameEn: 'BREACH · CRITICAL',
    shockRadius: 148,
    flashRadius: 70,
    chunks: 7,
    shards: 16,
    smokePuffs: 9,
    embers: 24,
    arcs: 4,
    life: 1.15,
    shake: 9.5,
    designNote: 'HP 跌破 15% 进入濒毁档：7 块装甲瓣崩落、最大冲击环与闪光、9 团浓烟、24 颗余烬、4 道反应堆电弧，只差最后一击。',
  },
};

export const BASE_BREACH_ORDER: readonly BaseFxBreachLevel[] = [1, 2, 3];

/* ───────────────────────── 受损持续表现（环境战损）规则 ───────────────────────── */

export interface BaseAmbientRule {
  readonly level: BaseDamageLevel;
  /** 每秒烟团数 */
  readonly smokePerSecond: number;
  /** 每秒余烬数 */
  readonly emberPerSecond: number;
  /** 每秒反应堆电弧数 */
  readonly arcPerSecond: number;
  /** 烟团半径基准（母版 px） */
  readonly smokeSize: number;
  /** 余烬半径基准（母版 px） */
  readonly emberSize: number;
  readonly note: string;
}

export const BASE_AMBIENT_RULES: readonly BaseAmbientRule[] = [
  { level: 0, smokePerSecond: 0, emberPerSecond: 0, arcPerSecond: 0, smokeSize: 13, emberSize: 2.2, note: '完好：无持续战损表现。' },
  { level: 1, smokePerSecond: 1.4, emberPerSecond: 0.8, arcPerSecond: 0, smokeSize: 13, emberSize: 2.2, note: '受损：稀薄烟团与零星余烬。' },
  { level: 2, smokePerSecond: 2.4, emberPerSecond: 1.8, arcPerSecond: 0.35, smokeSize: 16, emberSize: 2.6, note: '重创：持续烟团 + 余烬，偶发反应堆电弧。' },
  { level: 3, smokePerSecond: 3.4, emberPerSecond: 3.0, arcPerSecond: 0.9, smokeSize: 19, emberSize: 3.0, note: '濒毁：浓烟 + 密集余烬 + 频繁电弧。' },
  { level: 4, smokePerSecond: 2.4, emberPerSecond: 1.8, arcPerSecond: 0.3, smokeSize: 18, emberSize: 2.6, note: '已毁：残骸持续冒烟、余烬与偶发电弧。' },
];

export function baseAmbientRule(level: number): BaseAmbientRule {
  const i = Math.max(0, Math.min(BASE_AMBIENT_RULES.length - 1, Math.round(Number.isFinite(level) ? level : 0)));
  return BASE_AMBIENT_RULES[i];
}

/* ───────────────────────── 基地摧毁爆炸（8 帧翻转书） ───────────────────────── */

export const BASE_EXPLOSION_FRAME_COUNT = 8;
export const BASE_EXPLOSION_COLS = 4;
export const BASE_EXPLOSION_ROWS = 2;
export const BASE_EXPLOSION_FRAME_SIZE = 512;
export const BASE_EXPLOSION_ATLAS_WIDTH = BASE_EXPLOSION_FRAME_SIZE * BASE_EXPLOSION_COLS;
export const BASE_EXPLOSION_ATLAS_HEIGHT = BASE_EXPLOSION_FRAME_SIZE * BASE_EXPLOSION_ROWS;
export const BASE_EXPLOSION_ANCHOR: BaseFxVec2 = [256, 256];
/** 帧间隔（秒）与总时长（秒） */
export const BASE_EXPLOSION_FRAME_DURATION = 0.13;
export const BASE_EXPLOSION_TOTAL_DURATION = Number((BASE_EXPLOSION_FRAME_DURATION * BASE_EXPLOSION_FRAME_COUNT).toFixed(2));
/** 最后一帧淡出保持时间（秒）：爆炸记录总寿命 = 总时长 + 保持 */
export const BASE_EXPLOSION_HOLD = 0.24;
export const BASE_EXPLOSION_LIFE = Number((BASE_EXPLOSION_TOTAL_DURATION + BASE_EXPLOSION_HOLD).toFixed(2));
/** 最大半径（512 坐标系 px）= 6 格：与战场殉爆波及半径同尺度 */
export const BASE_EXPLOSION_MAX_RADIUS = 240;
export const BASE_EXPLOSION_SAFE_MARGIN = 12;
export const BASE_EXPLOSION_SEED = 20261226;

export interface BaseExplosionFrameModel {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  readonly nameEn: string;
  /** 该帧起始时间（秒） */
  readonly time: number;
  /** 火球半径（512 坐标系 px） */
  readonly fireRadius: number;
  /** 火焰强度 0–1 */
  readonly intensity: number;
  /** 八段冲击环半径（0 = 无）与透明度 */
  readonly shockRadius: number;
  readonly shockAlpha: number;
  /** 烟尘强度 0–1 */
  readonly smoke: number;
  /** 碎片强度 0–1 */
  readonly debris: number;
  /** 闪白强度 0–1 */
  readonly flash: number;
  /** 阵营色反应堆过载环半径（0 = 无）与透明度 */
  readonly energyRadius: number;
  readonly energyAlpha: number;
}

function explosionFrame(
  index: number,
  key: string,
  label: string,
  nameEn: string,
  fireRadius: number,
  intensity: number,
  shockRadius: number,
  shockAlpha: number,
  smoke: number,
  debris: number,
  flash: number,
  energyRadius: number,
  energyAlpha: number,
): BaseExplosionFrameModel {
  return {
    index,
    key,
    label,
    nameEn,
    time: Number((index * BASE_EXPLOSION_FRAME_DURATION).toFixed(2)),
    fireRadius,
    intensity,
    shockRadius,
    shockAlpha,
    smoke,
    debris,
    flash,
    energyRadius,
    energyAlpha,
  };
}

export const BASE_EXPLOSION_FRAMES: readonly BaseExplosionFrameModel[] = [
  explosionFrame(0, 'ignition', '核心过载闪爆', 'IGNITION', 56, 1.0, 70, 0.92, 0.04, 0.08, 1.0, 92, 1.0),
  explosionFrame(1, 'bloom', '火球绽放', 'BLOOM', 112, 0.98, 118, 0.84, 0.12, 0.36, 0.66, 142, 0.86),
  explosionFrame(2, 'peak', '峰值火球', 'PEAK', 158, 0.92, 166, 0.68, 0.24, 0.7, 0.3, 186, 0.56),
  explosionFrame(3, 'shockwave', '八段冲击环', 'SHOCKWAVE', 172, 0.76, 206, 0.5, 0.42, 0.96, 0.08, 216, 0.28),
  explosionFrame(4, 'burst', '火球碎裂', 'BURST', 156, 0.58, 224, 0.26, 0.66, 1.0, 0, 0, 0),
  explosionFrame(5, 'collapse', '烟尘翻涌', 'COLLAPSE', 114, 0.4, 234, 0.08, 0.88, 0.7, 0, 0, 0),
  explosionFrame(6, 'smoke', '余烬浓烟', 'SMOKE', 70, 0.24, 0, 0, 0.86, 0.42, 0, 0, 0),
  explosionFrame(7, 'embers', '残火散尽', 'EMBERS', 34, 0.12, 0, 0, 0.54, 0.16, 0, 0, 0),
];

export const BASE_EXPLOSION_SPEC = {
  key: 'explosion',
  name: '基地摧毁爆炸',
  nameEn: 'BASE DESTRUCTION EXPLOSION',
  cols: BASE_EXPLOSION_COLS,
  rows: BASE_EXPLOSION_ROWS,
  frameCount: BASE_EXPLOSION_FRAME_COUNT,
  frameSize: BASE_EXPLOSION_FRAME_SIZE,
  atlasWidth: BASE_EXPLOSION_ATLAS_WIDTH,
  atlasHeight: BASE_EXPLOSION_ATLAS_HEIGHT,
  frameDuration: BASE_EXPLOSION_FRAME_DURATION,
  totalDuration: BASE_EXPLOSION_TOTAL_DURATION,
  hold: BASE_EXPLOSION_HOLD,
  life: BASE_EXPLOSION_LIFE,
  anchor: { x: BASE_EXPLOSION_ANCHOR[0], y: BASE_EXPLOSION_ANCHOR[1] },
  maxRadius: BASE_EXPLOSION_MAX_RADIUS,
  safeMargin: BASE_EXPLOSION_SAFE_MARGIN,
  seed: BASE_EXPLOSION_SEED,
  pxPerCell: BASE_FX_PX_PER_CELL,
  designNote:
    '俯视正交 8 帧翻转书：核心过载闪爆（白热 + 阵营色四段能量环）→ 火球绽放 → 峰值火球（12 向爆裂尖刺）→ 八段冲击环扩张 + 八角基座崩解 → 火球碎裂 + 装甲瓣 / 炮塔顶盖 / 警戒斜纹碎片抛射 → 烟尘翻涌 → 余烬浓烟 → 残火散尽。',
  usage:
    '按帧间隔 0.13s 顺序播放 8 帧（4×2 图集，单帧 512×512，锚点即帧中心）；播完后保持末帧淡出 0.24s，并叠加永久焦痕与残骸。',
} as const;

/* ───────────────────────── 殉爆焦痕贴花 ───────────────────────── */

export const BASE_SCORCH_SIZE = 512;
export const BASE_SCORCH_ANCHOR: BaseFxVec2 = [256, 256];
export const BASE_SCORCH_MAX_RADIUS = 240;
export const BASE_SCORCH_SEED = 20261227;
export const BASE_SCORCH_CRACK_COUNT = 11;
export const BASE_SCORCH_HOT_CRACK_COUNT = 5;
export const BASE_SCORCH_SHARD_COUNT = 14;

export const BASE_SCORCH_SPEC = {
  key: 'scorch',
  name: '殉爆焦痕',
  nameEn: 'SCORCH DECAL',
  file: 'base-explosion-scorch.png',
  size: BASE_SCORCH_SIZE,
  anchor: { x: BASE_SCORCH_ANCHOR[0], y: BASE_SCORCH_ANCHOR[1] },
  maxRadius: BASE_SCORCH_MAX_RADIUS,
  crackCount: BASE_SCORCH_CRACK_COUNT,
  hotCrackCount: BASE_SCORCH_HOT_CRACK_COUNT,
  shardCount: BASE_SCORCH_SHARD_COUNT,
  seed: BASE_SCORCH_SEED,
  designNote:
    '不规则放射状焦黑冲击痕：中心炭核 + 外圈烟熏渐变 + 14 道烧灼楔形 + 11 条放射裂纹（5 条残留橙色余温）+ 14 块切角装甲 / 机械 / 警戒斜纹残片，完整落在 512 帧内且四角全透明。',
  usage: '爆炸序列播完后永久叠加在基地残骸下方（锚点对齐基地核心中心，直径约 409 px = 12.8 格），余温随时间从 1 冷却到 0.35。',
} as const;

/* ───────────────────────── 受击反馈规则（纯数据 / 纯函数） ───────────────────────── */

export interface BaseFxFeedbackRules {
  /** 击穿爆点存活时间（秒） */
  readonly hitPenetrateLife: number;
  /** 未击穿 / 跳弹爆点存活时间（秒） */
  readonly hitDeflectLife: number;
  /** 炮塔被毁爆点存活时间（秒） */
  readonly turretBurstLife: number;
  /** 基地受击血条闪白时长（秒） */
  readonly barFlashLife: number;
  /** 未击穿镜头震动幅度（px） */
  readonly shakeDeflect: number;
  /** 击穿镜头震动幅度（px） */
  readonly shakePenetrate: number;
  /** 炮塔受击（未击穿）镜头震动幅度（px） */
  readonly shakeTurretHitDeflect: number;
  /** 炮塔受击（击穿）镜头震动幅度（px） */
  readonly shakeTurretHitPenetrate: number;
  /** 炮塔被毁镜头震动幅度（px） */
  readonly shakeTurretBurst: number;
  /** 基地被毁镜头震动幅度（px） */
  readonly shakeDestroyed: number;
  /** 普通受击震动衰减时长（秒） */
  readonly shakeLife: number;
  /** 基地被毁震动衰减时长（秒） */
  readonly explodeShakeLife: number;
  /** 基地受击爆点整体缩放（母版 128，半径 60 = 1.5 格） */
  readonly impactScale: number;
  /** 未击穿爆点相对击穿的缩放 */
  readonly deflectScale: number;
  /** 炮塔受击爆点相对基地受击的缩放 */
  readonly turretImpactScale: number;
  /** 阶段跃迁爆点存活时间是否跟随档位（true = 用 BASE_BREACH_STATES[level].life） */
  readonly breachLifeByLevel: boolean;
  /** 环境战损粒子总数上限 */
  readonly ambientMaxParticles: number;
  /** 永久焦痕最多保留数量 */
  readonly maxScorches: number;
  /** 焦痕余温冷却时长（秒，从 1 线性冷却到 0.35） */
  readonly scorchCoolSeconds: number;
}

export const BASE_FX_FEEDBACK: BaseFxFeedbackRules = {
  hitPenetrateLife: 0.34,
  hitDeflectLife: 0.26,
  turretBurstLife: BASE_TURRET_BURST.life,
  barFlashLife: 0.5,
  shakeDeflect: 2.4,
  shakePenetrate: 4.6,
  shakeTurretHitDeflect: 1.6,
  shakeTurretHitPenetrate: 3.0,
  shakeTurretBurst: 3.2,
  shakeDestroyed: 14,
  shakeLife: 0.42,
  explodeShakeLife: 0.7,
  impactScale: 1.05,
  deflectScale: 0.92,
  turretImpactScale: 0.62,
  breachLifeByLevel: true,
  ambientMaxParticles: 160,
  maxScorches: 4,
  scorchCoolSeconds: 8,
};

/** 受击结算 → 爆点种类（击穿 → penetrate；未击穿 / 无效 → deflect） */
export function baseHitKindFor(penetrated: boolean, _blocked: boolean): BaseFxHitKind {
  return penetrated ? 'penetrate' : 'deflect';
}

/** 阵营 + 爆点种类 → 贴图 key */
export function baseHitSpriteKey(side: BaseSide, kind: BaseFxHitKind): BaseFxHitSpriteKey {
  return `hit-${kind}-${side}`;
}

/** 受击爆点存活时间（秒） */
export function baseHitImpactLife(kind: BaseFxHitKind): number {
  return kind === 'penetrate' ? BASE_FX_FEEDBACK.hitPenetrateLife : BASE_FX_FEEDBACK.hitDeflectLife;
}

/** 受击爆点绘制缩放（击穿 > 未击穿） */
export function baseHitImpactScale(kind: BaseFxHitKind): number {
  return BASE_FX_FEEDBACK.impactScale * (kind === 'penetrate' ? 1 : BASE_FX_FEEDBACK.deflectScale);
}

/** 受击镜头震动幅度（px）：击穿 > 未击穿 */
export function baseFxShakeFor(kind: BaseFxHitKind): number {
  return kind === 'penetrate' ? BASE_FX_FEEDBACK.shakePenetrate : BASE_FX_FEEDBACK.shakeDeflect;
}

/** 受损档位跃迁 → 阶段跃迁档位（1 / 2 / 3）；同档、回升或直接进入已毁（4）返回 null */
export function baseBreachLevelFor(previousLevel: number, nextLevel: number): BaseFxBreachLevel | null {
  if (!Number.isFinite(previousLevel) || !Number.isFinite(nextLevel)) return null;
  const prev = Math.max(0, Math.min(4, Math.round(previousLevel)));
  const next = Math.max(0, Math.min(4, Math.round(nextLevel)));
  if (next > prev && next >= 1 && next <= 3) return next as BaseFxBreachLevel;
  return null;
}

/** 时间（秒）→ 爆炸帧序号（0–7，越界自动夹紧） */
export function baseExplosionFrameAt(timeSeconds: number): number {
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  if (t <= 0) return 0;
  const raw = Math.floor(t / BASE_EXPLOSION_FRAME_DURATION);
  return Math.max(0, Math.min(BASE_EXPLOSION_FRAME_COUNT - 1, raw));
}

/** 帧序号 → 该帧起始时间（秒） */
export function baseExplosionFrameTime(index: number): number {
  const i = Math.max(0, Math.min(BASE_EXPLOSION_FRAME_COUNT - 1, Math.round(Number.isFinite(index) ? index : 0)));
  return Number((i * BASE_EXPLOSION_FRAME_DURATION).toFixed(2));
}

/** 帧序号 → 4 × 2 图集内的像素矩形（行优先） */
export function baseExplosionFrameRect(index: number): { x: number; y: number; w: number; h: number } {
  const i = Math.max(0, Math.min(BASE_EXPLOSION_FRAME_COUNT - 1, Math.round(Number.isFinite(index) ? index : 0)));
  const col = i % BASE_EXPLOSION_COLS;
  const row = Math.floor(i / BASE_EXPLOSION_COLS);
  const s = BASE_EXPLOSION_FRAME_SIZE;
  return { x: col * s, y: row * s, w: s, h: s };
}

/** 帧序号 → 整段动画的归一化进度 0–1（用于碎片 / 火星 / 烟尘连续运动） */
export function baseExplosionFrameProgress(index: number): number {
  const i = Math.max(0, Math.min(BASE_EXPLOSION_FRAME_COUNT - 1, Math.round(Number.isFinite(index) ? index : 0)));
  return i / (BASE_EXPLOSION_FRAME_COUNT - 1);
}

/** 爆炸记录年龄（秒）→ 末帧保持阶段的淡出透明度（1 → 0，超时归 0） */
export function baseExplosionHoldAlpha(age: number): number {
  const t = Number.isFinite(age) ? age : 0;
  if (t <= BASE_EXPLOSION_TOTAL_DURATION) return 1;
  const k = (t - BASE_EXPLOSION_TOTAL_DURATION) / BASE_EXPLOSION_HOLD;
  return Math.max(0, Math.min(1, 1 - k));
}

/** 焦痕余温：从 1 随年龄线性冷却到 0.35 */
export function baseScorchHeat(age: number): number {
  const t = Math.max(0, Number.isFinite(age) ? age : 0);
  const k = Math.min(1, t / BASE_FX_FEEDBACK.scorchCoolSeconds);
  return Number((1 - k * 0.65).toFixed(4));
}

/* ───────────────────────── 贴图清单（烘焙 / 图集 / 测试统一口径） ───────────────────────── */

export interface BaseFxSpriteSpec {
  readonly key: BaseFxSpriteKey;
  readonly file: string;
  readonly group: 'hit' | 'turret';
  readonly side: BaseSide | 'both';
  readonly kind: BaseFxHitKind | 'burst';
  readonly label: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly note: string;
}

const SIDE_ORDER: readonly BaseSide[] = ['player', 'enemy'];

export const BASE_FX_SPRITES: readonly BaseFxSpriteSpec[] = [
  ...BASE_HIT_KIND_ORDER.flatMap((kind) =>
    SIDE_ORDER.map((side): BaseFxSpriteSpec => {
      const impact = BASE_HIT_IMPACTS[kind];
      const faction = BASE_FX_FACTIONS[side];
      return {
        key: baseHitSpriteKey(side, kind),
        file: `base-${baseHitSpriteKey(side, kind)}.png`,
        group: 'hit',
        side,
        kind,
        label: `${faction.label} · ${impact.label}`,
        nameEn: `${impact.nameEn} · ${side.toUpperCase()}`,
        accent: impact.accent,
        note: impact.designNote,
      };
    }),
  ),
  {
    key: BASE_TURRET_BURST.key,
    file: BASE_TURRET_BURST.file,
    group: 'turret',
    side: 'both',
    kind: 'burst',
    label: BASE_TURRET_BURST.label,
    nameEn: BASE_TURRET_BURST.nameEn,
    accent: BASE_TURRET_BURST.accent,
    note: BASE_TURRET_BURST.designNote,
  },
];

export interface BaseFxFileSpec {
  readonly file: string;
  readonly label: string;
  readonly size: string;
  readonly kind: 'sprite' | 'atlas' | 'decal' | 'metadata' | 'sheet';
  readonly note: string;
}

/** 烘焙产物清单（public/assets/base-fx/） */
export const BASE_FX_FILES: readonly BaseFxFileSpec[] = [
  ...BASE_FX_SPRITES.map(
    (s): BaseFxFileSpec => ({
      file: s.file,
      label: s.label,
      size: `${BASE_FX_TEXTURE_SIZE} × ${BASE_FX_TEXTURE_SIZE}`,
      kind: 'sprite',
      note: s.nameEn,
    }),
  ),
  {
    file: 'base-explosion-player-atlas.png',
    label: '基地摧毁爆炸图集 · 我方',
    size: `${BASE_EXPLOSION_ATLAS_WIDTH} × ${BASE_EXPLOSION_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 × 2 帧翻转书 · 阵营色反应堆过载环为天蓝',
  },
  {
    file: 'base-explosion-enemy-atlas.png',
    label: '基地摧毁爆炸图集 · 敌方',
    size: `${BASE_EXPLOSION_ATLAS_WIDTH} × ${BASE_EXPLOSION_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 × 2 帧翻转书 · 阵营色反应堆过载环为玫红',
  },
  {
    file: BASE_SCORCH_SPEC.file,
    label: BASE_SCORCH_SPEC.name,
    size: `${BASE_SCORCH_SIZE} × ${BASE_SCORCH_SIZE}`,
    kind: 'decal',
    note: '爆炸结束后永久叠加在残骸下方',
  },
  {
    file: 'base-fx-atlas.json',
    label: '图集元数据',
    size: 'JSON',
    kind: 'metadata',
    note: '帧矩形、锚点、色板、反馈规则与像素自检结果',
  },
  {
    file: 'base-fx-sheet.png',
    label: '美术总览图',
    size: '1920 × 1160',
    kind: 'sheet',
    note: '受击爆点 / 炮塔殉爆 / 爆炸 8 帧 / 焦痕 / 色板总览',
  },
];

/** 基地受击与爆炸美术整体元信息（供烘焙脚本 / 测试统一读取） */
export const BASE_FX_MODEL = {
  name: '基地受击与爆炸美术',
  nameEn: 'BASE HIT & EXPLOSION FX',
  masterSize: BASE_FX_MASTER_SIZE,
  anchor: { x: BASE_FX_ANCHOR[0], y: BASE_FX_ANCHOR[1] },
  textureSize: BASE_FX_TEXTURE_SIZE,
  textureScale: BASE_FX_TEXTURE_SCALE,
  safeRadius: BASE_FX_SAFE_RADIUS,
  pxPerCell: BASE_FX_PX_PER_CELL,
  coreRadiusPx: BASE_FX_CORE_RADIUS_PX,
  footprintRadiusPx: BASE_FX_FOOTPRINT_RADIUS_PX,
  spriteCount: BASE_FX_SPRITES.length,
  explosion: BASE_EXPLOSION_SPEC,
  scorch: BASE_SCORCH_SPEC,
  feedback: BASE_FX_FEEDBACK,
  breach: BASE_BREACH_STATES,
  ambient: BASE_AMBIENT_RULES,
} as const;
