/**
 * 基地美术建模层（纯几何 / 材质 / 状态数据，零 DOM、零外部资产依赖）
 *
 * 对应 src/base 的基地规格，为「基地」设计三层可独立绘制与回转的美术模型：
 * 1. 平台层（BasePlatformModel）：半径 2.4 格的八角警戒基座，不阻挡坦克行驶；
 * 2. 核心堡垒层（BaseCoreModel）：半径 1.5 格的实体核心，8 片陶瓷装甲瓣 + 四段式反应堆光环 + 4 条能量导管；
 * 3. 防御炮塔层（BaseTurretModel）：与核心同轴的固定式标准炮塔，回转中心 = 基地核心中心，
 *    复用标准炮美术（weaponModel / weaponTexture），炮口落在 1.6 格（64 母版 px）处。
 *
 * 母版坐标约定：
 * - 母版 256 × 256，锚点 BASE_ART_ANCHOR = (128, 128) 对应基地核心中心（= 炮塔回转枢轴）；
 * - +X 为基地正面（面向敌方基地 / 前方停机坪方向），+Y 向下（俯视）；
 * - 比例 BASE_ART_PX_PER_CELL = 40：1 格 = 40 母版 px，全部尺寸直接由 BASE_SPEC / BASE_TURRET_SPEC 换算，
 *   保证「平台 2.4 格 = 96 px、核心 1.5 格 = 60 px、停机坪 2.6 格 = 104 px、炮口 1.6 格 = 64 px」与逻辑同口径；
 * - 输出贴图默认 512 × 512（2× 母版 RGBA）。
 *
 * 美术方向【精密沙盘 · 固定工事】：
 * - 沿用底盘 / 武器同一套结构暗部、机械蓝灰、陶瓷装甲、高光与深接缝色板；
 * - 平台用八角切面 + 机械暗色甲板压暗，核心用陶瓷装甲瓣 + 白色高热反应堆提亮，形成清晰的主次与可打击目标；
 * - 阵营识别只落在识别色上：我方天蓝 #38BDF8 / 双箭头徽记，敌方玫红 #FB7185 / 裂菱徽记，与整合版标记色一致；
 * - 受损按 HP 比例分 4 档（完好 / 受损 / 重创 / 濒毁）+ 已毁残骸：装甲缺口、裂纹、焦痕、反应堆熄灭、炮塔消失。
 */

import { BASE_SPEC, BASE_TURRET_SPEC, type BaseSide } from '../base';
import { WEAPON_MODELS } from '../weapons/weaponModel';

export type BaseVec2 = readonly [number, number];

/* ───────────────────────── 母版与换算常量 ───────────────────────── */

/** 母版边长（px）：与底盘 / 武器同尺度思维，基地占地更大所以用 256 母版 */
export const BASE_ART_MASTER_SIZE = 256;
/** 母版锚点：基地核心中心（= 炮塔回转枢轴） */
export const BASE_ART_ANCHOR: BaseVec2 = [128, 128];
/** 母版比例：1 格 = 40 母版 px */
export const BASE_ART_PX_PER_CELL = 40;
/** 烘焙贴图默认边长（2× 母版） */
export const BASE_ART_TEXTURE_SIZE = 512;
export const BASE_ART_TEXTURE_SCALE = BASE_ART_TEXTURE_SIZE / BASE_ART_MASTER_SIZE;

/** 平台半径（母版 px）：2.4 格 → 96 */
export const BASE_ART_FOOTPRINT_RADIUS = BASE_SPEC.footprintRadius * BASE_ART_PX_PER_CELL;
/** 核心半径（母版 px）：1.5 格 → 60 */
export const BASE_ART_CORE_RADIUS = BASE_SPEC.coreRadius * BASE_ART_PX_PER_CELL;
/** 停机坪距离（母版 px）：2.6 格 → 104 */
export const BASE_ART_APRON_DISTANCE = BASE_SPEC.spawnApronDistance * BASE_ART_PX_PER_CELL;
/** 炮口偏移（母版 px）：1.6 格 → 64 */
export const BASE_ART_MUZZLE_OFFSET = BASE_TURRET_SPEC.muzzleOffset * BASE_ART_PX_PER_CELL;

const turretWeaponModel = WEAPON_MODELS[BASE_TURRET_SPEC.weapon.id];

/**
 * 防御炮塔武器缩放：让标准炮模型的炮口局部 X 恰好落在 1.6 格（64 母版 px）处。
 * 标准炮 muzzle[0] = 65 → 64 / 65 ≈ 0.9846，与武器母版近似 1:1，炮管粗细与车体比例自然。
 */
export const BASE_ART_TURRET_WEAPON_SCALE = BASE_ART_MUZZLE_OFFSET / turretWeaponModel.muzzle[0];
/** 防御炮塔满后坐位移（母版 px）= 标准炮后坐行程 × 武器缩放 */
export const BASE_ART_TURRET_RECOIL_TRAVEL =
  turretWeaponModel.recoilTravel * BASE_ART_TURRET_WEAPON_SCALE;

/* ───────────────────────── 阵营识别 ───────────────────────── */

export interface BaseFactionArt {
  readonly side: BaseSide;
  readonly name: string;
  readonly nameEn: string;
  /** 主识别色（与整合版玩家 / 敌方标记色一致） */
  readonly accent: string;
  readonly accentLight: string;
  readonly accentDeep: string;
  /** 阵营徽记样式：我方双箭头朝前，敌方裂菱 */
  readonly emblem: 'double-chevron' | 'split-diamond';
  readonly designNote: string;
}

export const BASE_ART_FACTIONS: Readonly<Record<BaseSide, BaseFactionArt>> = {
  player: {
    side: 'player',
    name: '我方基地',
    nameEn: 'ALLIED BASE',
    accent: '#38BDF8',
    accentLight: '#7DD3FC',
    accentDeep: '#0C4A6E',
    emblem: 'double-chevron',
    designNote: '天蓝识别色 + 双箭头徽记：警戒环斜纹、反应堆光环、平台方位灯与炮塔识别条统一使用 #38BDF8。',
  },
  enemy: {
    side: 'enemy',
    name: '敌方基地',
    nameEn: 'HOSTILE BASE',
    accent: '#FB7185',
    accentLight: '#FDA4AF',
    accentDeep: '#881337',
    emblem: 'split-diamond',
    designNote: '玫红识别色 + 裂菱徽记：警戒环斜纹、反应堆光环、平台方位灯与炮塔识别条统一使用 #FB7185。',
  },
};

/* ───────────────────────── 平台层模型 ───────────────────────── */

export interface BasePlatformModel {
  /** 平台外缘半径（= 2.4 格 = 96）：不阻挡坦克行驶 */
  readonly radius: number;
  /** 甲板八角半径 */
  readonly deckRadius: number;
  /** 外圈警戒环（斜纹识别带）外 / 内半径 */
  readonly hazardOuter: number;
  readonly hazardInner: number;
  /** 回转轴承环外 / 内半径（位于核心外侧 60–68） */
  readonly bearingOuter: number;
  readonly bearingInner: number;
  /** 八角边数 */
  readonly sides: 8;
  /** 八角顶点起始角（度）：22.5° 使平直边正对 +X 正面 */
  readonly vertexOffsetDeg: 22.5;
  /** 甲板径向分缝数（与八角顶点同向） */
  readonly radialSeams: 8;
  /** 警戒斜纹宽度 / 间距（母版 px） */
  readonly hazardStripeWidth: number;
  readonly hazardStripeGap: number;
  /** 锚固块：数量 / 分布半径 / 边长 / 切角 */
  readonly anchorCount: 8;
  readonly anchorOrbit: number;
  readonly anchorSize: number;
  readonly anchorChamfer: number;
  /** 轴承刻度：数量 / 长刻度间隔 */
  readonly bearingTicks: 24;
  readonly bearingTickLongEvery: 3;
  readonly bearingTickInner: number;
  readonly bearingTickOuter: number;
  /** 平台外沿方位灯：数量 / 分布半径 / 尺寸 */
  readonly rimLights: 8;
  readonly rimLightOrbit: number;
  readonly rimLightWidth: number;
  readonly rimLightHeight: number;
  /** 正面（+X）方位标记底板 */
  readonly frontMarker: {
    readonly fromR: number;
    readonly toR: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 背面（-X）供电电容舱 */
  readonly rearPowerUnit: {
    readonly fromR: number;
    readonly toR: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 两翼（±90°）接线盒 */
  readonly sideJunction: {
    readonly fromR: number;
    readonly toR: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 四角（±45° / ±135°）检修盖板 */
  readonly cornerHatch: {
    readonly fromR: number;
    readonly toR: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 前方停机坪（出生点）引导标记：距离 = 2.6 格（104） */
  readonly apron: {
    readonly distance: number;
    readonly bracketFromX: number;
    readonly bracketToX: number;
    readonly bracketHalfHeight: number;
    readonly bracketTickY: number;
    readonly dashFrom: number;
    readonly dashTo: number;
    readonly reticleRadius: number;
    readonly reticleArm: number;
  };
  readonly designNote: string;
}

const platform: BasePlatformModel = {
  radius: BASE_ART_FOOTPRINT_RADIUS,
  deckRadius: 90.5,
  hazardOuter: 90.5,
  hazardInner: 82.5,
  bearingOuter: 68.2,
  bearingInner: 62,
  sides: 8,
  vertexOffsetDeg: 22.5,
  radialSeams: 8,
  hazardStripeWidth: 4.6,
  hazardStripeGap: 4.9,
  anchorCount: 8,
  anchorOrbit: 86,
  anchorSize: 9.2,
  anchorChamfer: 2.4,
  bearingTicks: 24,
  bearingTickLongEvery: 3,
  bearingTickInner: 63.1,
  bearingTickOuter: 66.1,
  rimLights: 8,
  rimLightOrbit: 93,
  rimLightWidth: 2.2,
  rimLightHeight: 3.8,
  frontMarker: { fromR: 70.5, toR: 81.5, halfWidth: 8.2, chamfer: 2.2 },
  rearPowerUnit: { fromR: 70, toR: 81.5, halfWidth: 8.8, chamfer: 2.4 },
  sideJunction: { fromR: 72, toR: 81, halfWidth: 6.2, chamfer: 1.8 },
  cornerHatch: { fromR: 73, toR: 81, halfWidth: 5, chamfer: 1.6 },
  apron: {
    distance: BASE_ART_APRON_DISTANCE,
    bracketFromX: 99,
    bracketToX: 107,
    bracketHalfHeight: 18,
    bracketTickY: 11.5,
    dashFrom: 98,
    dashTo: 112,
    reticleRadius: 3.2,
    reticleArm: 5.4,
  },
  designNote:
    '八角切面基座（外缘 96 = 2.4 格）：结构暗部外框 + 机械蓝灰甲板 + 阵营识别斜纹警戒环（82.5–90.5）+ 8 颗顶点锚固块 + 24 格回转刻度轴承环（62–68.2）。甲板八向分区：正面方位标记、背面供电电容舱、两翼接线盒、四角检修盖板；外沿 8 颗方位灯与前方停机坪引导标记（2.6 格 = 104）负责战场可读性。平台只作承载与识别，不参与碰撞。',
};

/* ───────────────────────── 核心堡垒层模型 ───────────────────────── */

export interface BaseCoreModel {
  /** 核心半径（= 1.5 格 = 60）：炮弹命中判定圆、坦克碰撞障碍圆 */
  readonly radius: number;
  /** 外圈暗色壳半径 */
  readonly outerShellRadius: number;
  /** 外圈陶瓷装甲瓣：数量 / 外径 / 内径 / 单片张角 / 圆角 / 铆钉轨道 */
  readonly petals: 8;
  readonly petalOuter: number;
  readonly petalInner: number;
  readonly petalSpanDeg: number;
  readonly petalCornerRadius: number;
  readonly petalBolts: 2;
  readonly boltOrbit: number;
  /** 内圈陶瓷领环（八角）：外径 / 内径 / 径向分缝 / 分缝末端铆钉半径 */
  readonly collarOuter: number;
  readonly collarInner: number;
  readonly collarGrooves: 8;
  readonly collarBoltOrbit: number;
  /** 反应堆环槽：外 / 内半径、光环半径 / 线宽、分段数 / 单段张角 / 卡箍数 */
  readonly reactorOuter: number;
  readonly reactorInner: number;
  readonly reactorRingRadius: number;
  readonly reactorRingWidth: number;
  readonly reactorArcs: 4;
  readonly reactorArcSpanDeg: number;
  readonly reactorClamps: 4;
  /** 中心炮塔基座 / 插口半径 */
  readonly socketRadius: number;
  readonly barbetteRadius: number;
  readonly hubRadius: number;
  /** 4 条正交能量导管（0° / 90° / 180° / 270°） */
  readonly conduitAnglesDeg: readonly [0, 90, 180, 270];
  readonly conduitWidth: number;
  readonly conduitEnergyWidth: number;
  readonly designNote: string;
}

const core: BaseCoreModel = {
  radius: BASE_ART_CORE_RADIUS,
  outerShellRadius: 58.6,
  petals: 8,
  petalOuter: 58.2,
  petalInner: 46.5,
  petalSpanDeg: 39,
  petalCornerRadius: 2.2,
  petalBolts: 2,
  boltOrbit: 52.4,
  collarOuter: 44.8,
  collarInner: 32,
  collarGrooves: 8,
  collarBoltOrbit: 41,
  reactorOuter: 32,
  reactorInner: 24,
  reactorRingRadius: 28,
  reactorRingWidth: 5,
  reactorArcs: 4,
  reactorArcSpanDeg: 62,
  reactorClamps: 4,
  socketRadius: 24,
  barbetteRadius: 22,
  hubRadius: 13,
  conduitAnglesDeg: [0, 90, 180, 270],
  conduitWidth: 4.6,
  conduitEnergyWidth: 1.7,
  designNote:
    '核心半径 60（1.5 格，实体障碍）：8 片陶瓷 / 陶瓷暗面交替的扇形装甲瓣（46.5–58.2）构成可读的受击面；内圈八角陶瓷领环（32–44.8）压住 4 条正交能量导管；24–32 环形反应堆槽内嵌四段式阵营色光环（±31°，四角卡箍），白色高热核心与底盘能量核心同一套语言；中心 24 半径插口承托回转炮塔，被毁后露出塌陷的焦黑反应堆坑。',
};

/* ───────────────────────── 防御炮塔层模型 ───────────────────────── */

export interface BaseTurretHousing {
  readonly rearX: number;
  readonly frontX: number;
  readonly halfWidth: number;
  readonly chamfer: number;
}

export interface BaseTurretModel {
  readonly weaponId: 'standard-cannon';
  readonly weaponName: string;
  /** 炮口偏移（母版 px）：1.6 格 = 64，与 BASE_TURRET_SPEC.muzzleOffset 同口径 */
  readonly muzzleOffset: number;
  /** 标准炮美术缩放 */
  readonly weaponScale: number;
  /** 满后坐位移（母版 px） */
  readonly recoilTravel: number;
  /** 炮塔基座环半径（压在核心中心插口上） */
  readonly barbetteRadius: number;
  /** 炮房（八角切面盒） */
  readonly housing: BaseTurretHousing;
  /** 尾部配重 / 电源舱 */
  readonly counterweight: BaseTurretHousing;
  /** 顶部装甲板（主要被武器防盾覆盖，露出侧缘） */
  readonly roofPlate: {
    readonly fromX: number;
    readonly toX: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 炮座导槽（武器下方的深色凹槽） */
  readonly gunTrough: {
    readonly fromX: number;
    readonly toX: number;
    readonly halfWidth: number;
    readonly chamfer: number;
  };
  /** 两侧颊甲（压在外沿，带阵营识别条） */
  readonly cheek: {
    readonly fromX: number;
    readonly toX: number;
    readonly y: number;
    readonly halfHeight: number;
  };
  /** 侧挂缓冲 / 供弹鼓（左右对称） */
  readonly drums: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
  /** 左前光学火控探头 / 右前散热格栅 */
  readonly optics: { readonly x: number; readonly y: number; readonly radius: number };
  readonly ventPod: { readonly fromX: number; readonly toX: number; readonly halfWidth: number };
  /** 炮塔所有实体（不含炮管）绕枢轴的最大回转半径 */
  readonly sweptRadius: number;
  readonly designNote: string;
}

const turretHousing: BaseTurretHousing = {
  rearX: -27,
  frontX: 25,
  halfWidth: 21,
  chamfer: 8,
};

const turretCounterweight: BaseTurretHousing = {
  rearX: -35,
  frontX: -24,
  halfWidth: 13,
  chamfer: 4,
};

/** 炮房八角切面轮廓（局部坐标，+X 为炮口方向） */
export function baseTurretHousingPoints(h: BaseTurretHousing): BaseVec2[] {
  const { rearX, frontX, halfWidth: hw, chamfer: c } = h;
  return [
    [rearX + c, -hw],
    [frontX - c, -hw],
    [frontX, -hw + c],
    [frontX, hw - c],
    [frontX - c, hw],
    [rearX + c, hw],
    [rearX, hw - c],
    [rearX, -hw + c],
  ];
}

const turret: BaseTurretModel = {
  weaponId: 'standard-cannon',
  weaponName: BASE_TURRET_SPEC.name,
  muzzleOffset: BASE_ART_MUZZLE_OFFSET,
  weaponScale: BASE_ART_TURRET_WEAPON_SCALE,
  recoilTravel: BASE_ART_TURRET_RECOIL_TRAVEL,
  barbetteRadius: 23.5,
  housing: turretHousing,
  counterweight: turretCounterweight,
  roofPlate: { fromX: -17, toX: 9, halfWidth: 13.5, chamfer: 4.2 },
  gunTrough: { fromX: 6, toX: 26, halfWidth: 12.5, chamfer: 3 },
  cheek: { fromX: -21, toX: 19, y: 17, halfHeight: 3.8 },
  drums: [
    { x: -7, y: -22.5, radius: 6.6 },
    { x: -7, y: 22.5, radius: 6.6 },
  ],
  optics: { x: 19.2, y: -15.5, radius: 2.6 },
  ventPod: { fromX: 13.5, toX: 24, halfWidth: 3.7 },
  sweptRadius: 37.3,
  designNote:
    '固定式标准炮塔（独立回转图层，枢轴 = 核心中心）：23.5 半径齿环基座 + 50×42 八角切面炮房 + 尾部配重电源舱 + 左右侧挂缓冲鼓 + 前肩光学火控探头 / 散热格栅 + 侧颊阵营识别条；武器直接复用标准炮美术，按 0.985 缩放使炮口恰好落在 1.6 格（64）处，满后坐回退约 4.14。炮塔不含炮管的回转半径 37.3 < 外圈装甲瓣内径 46.5，回转时不会扫出核心外沿。',
};

/* ───────────────────────── 受损档位（HP 比例 → 美术状态） ───────────────────────── */

export type BaseDamageLevel = 0 | 1 | 2 | 3 | 4;

export interface BaseDamageStateArt {
  readonly level: BaseDamageLevel;
  readonly key: 'intact' | 'damaged' | 'crippled' | 'critical' | 'destroyed';
  readonly label: string;
  readonly nameEn: string;
  /** 该档位 HP 比例下限（不含；0 档为 > 0.70，4 档为 ≤ 0） */
  readonly minRatioExclusive: number;
  /** 该档位 HP 比例上限（含） */
  readonly maxRatioInclusive: number;
  /** 对应 BASE_SPEC.maxHp 的整数 HP 区间 [min, max]（含端点） */
  readonly hpRange: readonly [number, number];
  /** 核心装甲裂纹数量 */
  readonly cracks: number;
  /** 焦痕数量 */
  readonly scorch: number;
  /** 装甲缺口数量（≤ 8 片装甲瓣） */
  readonly missingChunks: number;
  /** 反应堆辉光强度 0–1 */
  readonly glow: number;
  /** 烟雾强度 0–1 */
  readonly smoke: number;
  /** 余烬 / 火星数量 */
  readonly embers: number;
  readonly note: string;
}

const DAMAGE_THRESHOLDS = { damaged: 0.7, crippled: 0.4, critical: 0.15 } as const;
const MAX_BASE_HP = BASE_SPEC.maxHp;

function hpRangeBetween(loExclusive: number, hiInclusive: number): readonly [number, number] {
  if (hiInclusive <= 0) return [0, 0];
  return [Math.floor(MAX_BASE_HP * loExclusive) + 1, Math.floor(MAX_BASE_HP * hiInclusive)];
}

/** 基地五档美术状态（0 完好 / 1 受损 / 2 重创 / 3 濒毁 / 4 已毁），HP 区间与 baseDamageLevel 严格一致 */
export const BASE_ART_DAMAGE_STATES: readonly BaseDamageStateArt[] = [
  {
    level: 0,
    key: 'intact',
    label: '完好',
    nameEn: 'INTACT',
    minRatioExclusive: DAMAGE_THRESHOLDS.damaged,
    maxRatioInclusive: 1,
    hpRange: hpRangeBetween(DAMAGE_THRESHOLDS.damaged, 1),
    cracks: 0,
    scorch: 0,
    missingChunks: 0,
    glow: 1,
    smoke: 0,
    embers: 0,
    note: '装甲完整、反应堆满功率输出，警戒环与方位灯全亮，炮塔正常待机回转。',
  },
  {
    level: 1,
    key: 'damaged',
    label: '受损',
    nameEn: 'DAMAGED',
    minRatioExclusive: DAMAGE_THRESHOLDS.crippled,
    maxRatioInclusive: DAMAGE_THRESHOLDS.damaged,
    hpRange: hpRangeBetween(DAMAGE_THRESHOLDS.crippled, DAMAGE_THRESHOLDS.damaged),
    cracks: 3,
    scorch: 2,
    missingChunks: 0,
    glow: 0.78,
    smoke: 0.18,
    embers: 2,
    note: '装甲瓣出现裂纹与焦痕，反应堆辉光下降，平台轻度熏黑，炮塔仍可正常开火。',
  },
  {
    level: 2,
    key: 'crippled',
    label: '重创',
    nameEn: 'CRIPPLED',
    minRatioExclusive: DAMAGE_THRESHOLDS.critical,
    maxRatioInclusive: DAMAGE_THRESHOLDS.crippled,
    hpRange: hpRangeBetween(DAMAGE_THRESHOLDS.critical, DAMAGE_THRESHOLDS.crippled),
    cracks: 6,
    scorch: 4,
    missingChunks: 2,
    glow: 0.52,
    smoke: 0.45,
    embers: 5,
    note: '两片外圈装甲瓣崩落、内部骨架外露，反应堆光环明显变暗，核心冒烟并出现零星余烬。',
  },
  {
    level: 3,
    key: 'critical',
    label: '濒毁',
    nameEn: 'CRITICAL',
    minRatioExclusive: 0,
    maxRatioInclusive: DAMAGE_THRESHOLDS.critical,
    hpRange: hpRangeBetween(0, DAMAGE_THRESHOLDS.critical),
    cracks: 10,
    scorch: 7,
    missingChunks: 4,
    glow: 0.28,
    smoke: 0.78,
    embers: 9,
    note: '半数装甲瓣破损失去覆盖，反应堆濒临熄灭并剧烈冒烟，平台大面积焦黑开裂，只差最后一击。',
  },
  {
    level: 4,
    key: 'destroyed',
    label: '已毁',
    nameEn: 'DESTROYED',
    minRatioExclusive: 0,
    maxRatioInclusive: 0,
    hpRange: [0, 0],
    cracks: 14,
    scorch: 10,
    missingChunks: 6,
    glow: 0,
    smoke: 1,
    embers: 14,
    note: '基地被击毁：防御炮塔消失、反应堆彻底熄灭、中心插口塌陷为焦黑残坑，平台只剩余烬、残骸与浓烟。',
  },
];

/** 根据基地当前 HP 换算美术档位；已毁（alive=false 或 HP ≤ 0）恒为 4 档 */
export function baseDamageLevel(
  hp: number,
  maxHp: number = MAX_BASE_HP,
  alive = true,
): BaseDamageLevel {
  if (!alive || !Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0 || hp <= 0) {
    return 4;
  }
  const ratio = hp / maxHp;
  if (ratio > DAMAGE_THRESHOLDS.damaged) return 0;
  if (ratio > DAMAGE_THRESHOLDS.crippled) return 1;
  if (ratio > DAMAGE_THRESHOLDS.critical) return 2;
  return 3;
}

export function baseDamageState(level: BaseDamageLevel): BaseDamageStateArt {
  return BASE_ART_DAMAGE_STATES[Math.min(4, Math.max(0, level))];
}

/* ───────────────────────── 基地美术总模型 ───────────────────────── */

export interface BaseArtModel {
  readonly name: string;
  readonly nameEn: string;
  readonly keywords: readonly string[];
  readonly masterSize: number;
  readonly anchor: BaseVec2;
  readonly pxPerCell: number;
  readonly platform: BasePlatformModel;
  readonly core: BaseCoreModel;
  readonly turret: BaseTurretModel;
  readonly damageStates: readonly BaseDamageStateArt[];
  readonly designNote: string;
}

export const BASE_ART_MODEL: BaseArtModel = {
  name: '基地',
  nameEn: 'BASE CITADEL',
  keywords: ['八角警戒基座', '陶瓷装甲核心', '同轴标准炮塔', '四段反应堆光环', '五档受损残骸'],
  masterSize: BASE_ART_MASTER_SIZE,
  anchor: BASE_ART_ANCHOR,
  pxPerCell: BASE_ART_PX_PER_CELL,
  platform,
  core,
  turret,
  damageStates: BASE_ART_DAMAGE_STATES,
  designNote:
    '基地是「精密沙盘」风格的固定工事：平台层压暗承载、核心堡垒层用陶瓷装甲与阵营色反应堆提亮、防御炮塔层复用标准炮美术并独立回转。三层可拆开烘焙为图集，运行时按「静态底座（平台 + 核心）+ 回转炮塔」两件套合成；受损档位直接由基地 HP 比例换算。',
};

/** 计算指定后坐量下炮口在基地母版坐标中的位置（recoil ∈ [0, 1]） */
export function baseTurretMuzzleLocal(recoil = 0): { x: number; y: number } {
  const r = Math.min(1, Math.max(0, Number.isFinite(recoil) ? recoil : 0));
  return { x: BASE_ART_MUZZLE_OFFSET - r * BASE_ART_TURRET_RECOIL_TRAVEL, y: 0 };
}

/** 基地母版局部坐标 → 贴图像素坐标（pixelSize 为目标贴图边长） */
export function localToBaseArtTexture(
  point: BaseVec2,
  pixelSize: number = BASE_ART_TEXTURE_SIZE,
): { x: number; y: number } {
  const unit = pixelSize / BASE_ART_MASTER_SIZE;
  return {
    x: (BASE_ART_ANCHOR[0] + point[0]) * unit,
    y: (BASE_ART_ANCHOR[1] + point[1]) * unit,
  };
}
