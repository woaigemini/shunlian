/**
 * 四种武器配套炮弹的建模层（纯几何数据，零 DOM、零外部目录依赖）
 *
 * 包含两套模型：
 * 1. 静态弹药模型（RoundModel）：侧视图，弹底在局部 (0,0)、弹头朝 +X，用于弹药展示与装填 UI；
 * 2. 飞行弹丸模型（FlightModel）：俯视图，局部 (0,0) 为弹体碰撞/质心锚点，+X 为飞行方向，带曳光尾迹。
 *
 * 颜色与调试游乐场中的弹丸识别色保持一致（青柠 / 翠绿 / 天蓝 / 橙），
 * 只描述弹体本身与尾迹美术，不引用底盘、炮塔或桥接代码。
 */

import type { WeaponKind } from './types';
import { WEAPON_ACCENT_COLORS, WEAPON_CATALOG } from './catalog';

export type Vec2Tuple = readonly [number, number];

/* ───────────────────────── 材质键名 ───────────────────────── */

export type RoundMaterial =
  | 'brass'       // 黄铜弹壳
  | 'brassDark'   // 暗铜凹槽 / 底缘内侧
  | 'copper'      // 紫铜被甲 / 弹带高光
  | 'steel'       // 深钢弹体
  | 'steelMid'    // 中钢机械件 / 卡瓣
  | 'steelLight'  // 亮钢 / 引信 / 尾翼高光
  | 'tungsten'    // 钨钢穿甲杆（亮银）
  | 'accent';     // 弹种识别色（用 accentColor）

export interface RoundPiece {
  /** 闭合多边形顶点（局部坐标，弹底 x=0，轴向 y=0） */
  readonly points: readonly Vec2Tuple[];
  readonly material: RoundMaterial;
  /** 圆柱受光计算的参考最大半高 */
  readonly halfHeight: number;
  /** 多边形拐角圆角 */
  readonly cornerRadius?: number;
  readonly accentColor?: string;
}

/** 环带（箍环、弹带、识别色带、螺纹线、接缝线） */
export interface RoundBand {
  readonly fromX: number;
  readonly toX: number;
  readonly halfHeight: number;
  readonly material: RoundMaterial;
  readonly accentColor?: string;
  /** 是否为薄刻度/螺纹线（细暗线而非完整金属环） */
  readonly thin?: boolean;
  /** 是否向外凸出本体轮廓（弹带、加强箍筋）；false 时裁剪在本体轮廓内 */
  readonly protruding?: boolean;
}

/** 尾翼片（画在主体下层，从弹托两侧伸出） */
export interface RoundFin {
  readonly points: readonly Vec2Tuple[];
}

export interface RoundModel {
  readonly weaponId: WeaponKind;
  readonly name: string;
  /** 弹种名称（如 12.7mm 曳光机枪弹 / 75mm 尾翼稳定脱壳穿甲弹） */
  readonly ammoName: string;
  readonly caliberMm: number;
  /** 弹种结构说明 */
  readonly designNote: string;
  /** 全弹总长（局部母版单位，弹底 x=0 到弹头 x=totalLength） */
  readonly totalLength: number;
  /** 最大外径半高（不含尾翼，用于显示比例） */
  readonly maxRadius: number;
  /** 局部弹底映射在 128×128 母版上的位置（贴图锚点） */
  readonly masterOrigin: Vec2Tuple;
  readonly fins: readonly RoundFin[];
  /** 按从后到前顺序排列的主体段 */
  readonly pieces: readonly RoundPiece[];
  /** 环带 / 色环 / 细节线 */
  readonly bands: readonly RoundBand[];
}

/* ───────────────────────── 飞行弹丸模型 ───────────────────────── */

/** 飞行尾迹规格 */
export interface FlightTrailSpec {
  /** 尾迹起点局部 X（通常为弹尾位置） */
  readonly fromX: number;
  /** 尾迹末端局部 X（负值，向 -X 延伸） */
  readonly toX: number;
  /** 尾迹起始半宽（母版单位） */
  readonly halfWidthStart: number;
  readonly halfWidthEnd: number;
  /** 尾迹主色（曳光色） */
  readonly color: string;
  /** 尾迹亮核色 */
  readonly coreColor: string;
  /** 尾迹类型：连续曳光 / 尾焰 + 离散烟团 */
  readonly kind: 'tracer' | 'flameSmoke';
  /** flameSmoke 模式下的烟团（局部坐标、半径、不透明度） */
  readonly puffs?: readonly { x: number; y: number; r: number; alpha: number }[];
  /** 是否画高速弹两侧微弱气流斜线 */
  readonly speedLines?: boolean;
}

export interface FlightModel {
  readonly weaponId: WeaponKind;
  readonly name: string;
  /** 弹体识别色（与游乐场 weaponColor 完全一致） */
  readonly tracerColor: string;
  readonly accentColor: string;
  /** 弹体碰撞参考半径（母版单位） */
  readonly collisionRadius: number;
  /** 弹尖在局部坐标中的 X（碰撞参考前端） */
  readonly noseLocalX: number;
  /** 尾端局部 X */
  readonly tailLocalX: number;
  /** 弹体半宽 */
  readonly halfWidth: number;
  /** 弹体造型风格 */
  readonly bodyStyle: 'rifleBullet' | 'cannonShell' | 'apfsdsRod' | 'heavyShell';
  /** 弹体本身的主材质色与辅色 */
  readonly bodyMaterial: 'tungsten' | 'copperSteel' | 'steel' | 'steelDark';
  /** 在 128×64 母版中的锚点像素位置（弹体质心/碰撞中心） */
  readonly masterAnchor: Vec2Tuple;
  readonly trail: FlightTrailSpec;
}

/* ───────────────────────── 常量 ───────────────────────── */

/** 静态弹药母版 128×128，弹底锚点母版像素 (22, 64) */
export const ROUND_MASTER_SIZE = 128;
export const ROUND_MASTER_ORIGIN: Vec2Tuple = [22, 64];
export const ROUND_TEXTURE_SIZE = 256;

/** 飞行弹丸母版 128×64，锚点母版像素 (86, 32) */
export const FLIGHT_MASTER_WIDTH = 128;
export const FLIGHT_MASTER_HEIGHT = 64;
export const FLIGHT_MASTER_ANCHOR: Vec2Tuple = [86, 32];
export const FLIGHT_TEXTURE_WIDTH = 256;
export const FLIGHT_TEXTURE_HEIGHT = 128;

/** 曳光色与调试游乐场中的武器弹色一致 */
export const PROJECTILE_TRACER_COLORS: Readonly<Record<WeaponKind, string>> = WEAPON_ACCENT_COLORS;

/* ───────────────────────── 造型辅助：卵形弧线点列 ───────────────────────── */

/**
 * 生成卵形（ogive）头部的闭合多边形（局部坐标）：
 * t = 0 处与圆柱体平滑相切（斜率为 0），向弹头平滑收束到 tipHalf。
 */
function contourPolygon(topHalfPoints: readonly (readonly [number, number])[]): Vec2Tuple[] {
  const top = topHalfPoints.map(([x, h]) => [x, -h] as const);
  const bottom = [...topHalfPoints].reverse().map(([x, h]) => [x, h] as const);
  return [...top, ...bottom];
}

function ogivePolygon(fromX: number, toX: number, baseHalf: number, tipHalf: number, power = 1.2, steps = 14): Vec2Tuple[] {
  const top: Vec2Tuple[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = fromX + (toX - fromX) * t;
    const y = tipHalf + (baseHalf - tipHalf) * Math.pow(1 - t * t, power);
    top.push([x, -y]);
  }
  const bottom: Vec2Tuple[] = [];
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const x = fromX + (toX - fromX) * t;
    const y = tipHalf + (baseHalf - tipHalf) * Math.pow(1 - t * t, power);
    bottom.push([x, y]);
  }
  return [...top, ...bottom];
}

/* ───────────────────────── 静态弹药建模 ───────────────────────── */

const MG_ACCENT = PROJECTILE_TRACER_COLORS['machine-gun'];
const LC_ACCENT = PROJECTILE_TRACER_COLORS['light-cannon'];
const SC_ACCENT = PROJECTILE_TRACER_COLORS['standard-cannon'];
const HC_ACCENT = PROJECTILE_TRACER_COLORS['heavy-cannon'];

const roundMachineGun: RoundModel = {
  weaponId: 'machine-gun',
  name: '机枪弹',
  ammoName: '12.7mm 曳光重机枪弹',
  caliberMm: WEAPON_CATALOG['machine-gun'].caliberMm,
  designNote: '瓶形黄铜弹壳（底缘/抽壳槽/斜肩/颈部）＋ 覆铜钢船尾尖头弹 ＋ 青柠绿曳光弹尖识别帽',
  totalLength: 76,
  maxRadius: 6.0,
  masterOrigin: ROUND_MASTER_ORIGIN,
  fins: [],
  pieces: [
    // 被甲船尾尖头弹（根部伸入药筒颈部内部，由弹壳包住无黑缝）
    { points: contourPolygon([[43, 4.05], [48, 4.5], [53, 4.43], [58, 4.08], [63, 3.4], [68, 2.38], [72, 1.25], [76, 0.3]]), material: 'copper', halfHeight: 4.5, cornerRadius: 0.25 },
    // 整体黄铜弹壳（底缘、抽壳槽、弹壳体、斜肩、颈部一体成型）
    { points: contourPolygon([[0, 6.0], [2.2, 6.0], [2.2, 5.0], [3.4, 5.0], [3.4, 5.8], [38, 5.4], [42.5, 4.5], [45.2, 4.5]]), material: 'brass', halfHeight: 6.0, cornerRadius: 0.15 },
  ],
  bands: [
    { fromX: 5.2, toX: 5.9, halfHeight: 8, material: 'brassDark', thin: true },
    // 颈部收口细压痕
    { fromX: 44.2, toX: 44.7, halfHeight: 8, material: 'brassDark', thin: true },
    // 斜肩处极细分型线（淡，不断开弹壳）
    { fromX: 38, toX: 38.4, halfHeight: 8, material: 'brassDark', thin: true },
    // 漆面青柠绿曳光弹尖帽（整块贴合弹头轮廓）
    { fromX: 67.5, toX: 76.5, halfHeight: 10, material: 'accent', accentColor: MG_ACCENT },
  ],
};

const roundLightCannon: RoundModel = {
  weaponId: 'light-cannon',
  name: '轻炮弹',
  ammoName: '25mm 机炮穿甲爆破弹',
  caliberMm: WEAPON_CATALOG['light-cannon'].caliberMm,
  designNote: '紧凑黄铜药筒 ＋ 外凸黄铜弹带 ＋ 深钢卵形弹体 ＋ 翠绿弹种识别环 ＋ 亮钢弹头帽',
  totalLength: 70,
  maxRadius: 8.5,
  masterOrigin: ROUND_MASTER_ORIGIN,
  fins: [],
  pieces: [
    // 深钢卵形弹体（伸入药筒颈部，前端到引信帽座）
    { points: ogivePolygon(45, 70, 6.15, 0.55, 1.2), material: 'steel', halfHeight: 6.15 },
    // 一体黄铜药筒
    { points: contourPolygon([[0, 8.5], [2.6, 8.5], [2.6, 7.5], [4, 7.5], [4, 8.2], [40, 7.9], [45, 6.6], [49, 6.6]]), material: 'brass', halfHeight: 8.5, cornerRadius: 0.15 },
  ],
  bands: [
    { fromX: 40, toX: 40.4, halfHeight: 10, material: 'brassDark', thin: true },
    // 外凸黄铜弹带（紧接药筒口前端）
    { fromX: 48.8, toX: 54, halfHeight: 6.72, material: 'brass', protruding: true },
    // 翠绿识别漆环（贴合弹体曲线）
    { fromX: 56.2, toX: 61.2, halfHeight: 10, material: 'accent', accentColor: LC_ACCENT },
    // 亮钢弹头帽（漆面金属环，无黑框）
    { fromX: 64.8, toX: 70.5, halfHeight: 10, material: 'steelLight' },
  ],
};

const roundStandardCannon: RoundModel = {
  weaponId: 'standard-cannon',
  name: '标准炮弹',
  ammoName: '75mm 尾翼稳定脱壳穿甲弹',
  caliberMm: WEAPON_CATALOG['standard-cannon'].caliberMm,
  designNote: '短粗钢底药托 ＋ 三瓣式弹托卡瓣 ＋ 尾翼稳定片 ＋ 超细长钨钢穿甲杆 ＋ 天蓝动能识别环',
  totalLength: 90,
  maxRadius: 9.0,
  masterOrigin: ROUND_MASTER_ORIGIN,
  fins: [
    { points: [[24, -6.5], [32, -6.5], [26, -12.5], [21.5, -12.5]] },
    { points: [[24, 6.5], [32, 6.5], [26, 12.5], [21.5, 12.5]] },
  ],
  pieces: [
    // 钢底药托 + 弹壳段一体底座
    { points: contourPolygon([[0, 9.0], [2.8, 9.0], [2.8, 8.2], [4, 8.2], [4, 8.4], [21.5, 8.0]]), material: 'brass', halfHeight: 9.0, cornerRadius: 0.2 },
    // 钢底托环与弹托后箍
    { points: contourPolygon([[21, 8.1], [23, 7.4]]), material: 'steelMid', halfHeight: 8.1 },
    // 弹托卡瓣（楔形外廓）
    { points: contourPolygon([[22.8, 7.3], [41, 4.3]]), material: 'steelMid', halfHeight: 7.3, cornerRadius: 0.35 },
    // 钨钢细长穿甲杆 + 风帽
    { points: contourPolygon([[40.5, 2.25], [84, 1.85], [87.5, 0.9], [90, 0.18]]), material: 'tungsten', halfHeight: 2.25, cornerRadius: 0.2 },
  ],
  bands: [
    { fromX: 0, toX: 2.8, halfHeight: 12, material: 'steelMid' },
    { fromX: 2.8, toX: 3.5, halfHeight: 12, material: 'steel', thin: true },
    // 卡瓣箍槽细线
    { fromX: 27.5, toX: 28.2, halfHeight: 10, material: 'steel', thin: true },
    { fromX: 35.2, toX: 35.9, halfHeight: 10, material: 'steel', thin: true },
    // 卡瓣前缘金属箍环
    { fromX: 39.4, toX: 41.2, halfHeight: 4.5, material: 'steelLight', protruding: true },
    // 穿甲杆天蓝识别环
    { fromX: 43, toX: 46.4, halfHeight: 5, material: 'accent', accentColor: SC_ACCENT },
  ],
};

const roundHeavyCannon: RoundModel = {
  weaponId: 'heavy-cannon',
  name: '重炮弹',
  ammoName: '128mm 攻坚高爆榴弹',
  caliberMm: WEAPON_CATALOG['heavy-cannon'].caliberMm,
  designNote: '特粗加强筋黄铜药筒 ＋ 双道外凸铜弹带 ＋ 厚壁深钢钝头弹体 ＋ 双橙攻坚识别带 ＋ 顶部平头引信',
  totalLength: 84,
  maxRadius: 13.0,
  masterOrigin: ROUND_MASTER_ORIGIN,
  fins: [],
  pieces: [
    // 厚壁深钢钝头弹体（根部伸入药筒口，前端收至引信座）
    { points: ogivePolygon(38, 78, 11.0, 4.4, 1.05), material: 'steel', halfHeight: 11.0 },
    // 一体粗黄铜药筒（底缘暗铜钢底 + 主体药筒）
    { points: contourPolygon([[3, 12.4], [36, 12.0], [41, 11.1]]), material: 'brass', halfHeight: 12.4, cornerRadius: 0.2 },
    { points: contourPolygon([[0, 13.0], [3, 13.0], [3, 12.4]]), material: 'brassDark', halfHeight: 13.0, cornerRadius: 0.15 },
    // 顶部引信体（亮钢螺纹段 + 平头引信帽）
    { points: contourPolygon([[75.5, 4.1], [81, 3.8]]), material: 'steelLight', halfHeight: 4.1, cornerRadius: 0.3 },
    { points: contourPolygon([[80.6, 3.4], [84, 3.0]]), material: 'steelMid', halfHeight: 3.4, cornerRadius: 0.8 },
  ],
  bands: [
    // 药筒加强箍筋（外凸）
    { fromX: 6.5, toX: 8.8, halfHeight: 12.85, material: 'brassDark', protruding: true },
    { fromX: 11.5, toX: 13.8, halfHeight: 12.75, material: 'brassDark', protruding: true },
    // 双道外凸铜弹带（紧接药筒口）
    { fromX: 40.4, toX: 45.2, halfHeight: 11.55, material: 'copper', protruding: true },
    { fromX: 46.4, toX: 50.0, halfHeight: 11.05, material: 'copper', protruding: true },
    // 双橙攻坚识别漆带（贴合弹体弧度）
    { fromX: 55, toX: 60, halfHeight: 16, material: 'accent', accentColor: HC_ACCENT },
    { fromX: 62, toX: 64.8, halfHeight: 16, material: 'accent', accentColor: HC_ACCENT },
    // 引信螺纹细线
    { fromX: 77.2, toX: 77.8, halfHeight: 6, material: 'steel', thin: true },
    { fromX: 78.8, toX: 79.4, halfHeight: 6, material: 'steel', thin: true },
  ],
};

export const ROUND_MODELS: Readonly<Record<WeaponKind, RoundModel>> = {
  'machine-gun': roundMachineGun,
  'light-cannon': roundLightCannon,
  'standard-cannon': roundStandardCannon,
  'heavy-cannon': roundHeavyCannon,
};

/* ───────────────────────── 飞行弹丸建模 ───────────────────────── */

export const FLIGHT_MODELS: Readonly<Record<WeaponKind, FlightModel>> = {
  'machine-gun': {
    weaponId: 'machine-gun',
    name: '机枪曳光弹',
    tracerColor: MG_ACCENT,
    accentColor: MG_ACCENT,
    collisionRadius: 1.8,
    noseLocalX: 8,
    tailLocalX: -5,
    halfWidth: 1.7,
    bodyStyle: 'rifleBullet',
    bodyMaterial: 'copperSteel',
    masterAnchor: FLIGHT_MASTER_ANCHOR,
    trail: {
      fromX: -5,
      toX: -66,
      halfWidthStart: 3.0,
      halfWidthEnd: 0.5,
      color: MG_ACCENT,
      coreColor: '#ECFCCB',
      kind: 'tracer',
    },
  },
  'light-cannon': {
    weaponId: 'light-cannon',
    name: '轻炮弹丸',
    tracerColor: LC_ACCENT,
    accentColor: LC_ACCENT,
    collisionRadius: 2.4,
    noseLocalX: 10,
    tailLocalX: -5,
    halfWidth: 2.5,
    bodyStyle: 'cannonShell',
    bodyMaterial: 'steel',
    masterAnchor: FLIGHT_MASTER_ANCHOR,
    trail: {
      fromX: -5,
      toX: -58,
      halfWidthStart: 3.6,
      halfWidthEnd: 0.7,
      color: LC_ACCENT,
      coreColor: '#D1FAE5',
      kind: 'tracer',
      puffs: [
        { x: -18, y: 1.4, r: 2.0, alpha: 0.12 },
        { x: -29, y: -1.6, r: 2.6, alpha: 0.08 },
      ],
    },
  },
  'standard-cannon': {
    weaponId: 'standard-cannon',
    name: '标准炮长杆穿甲弹',
    tracerColor: SC_ACCENT,
    accentColor: SC_ACCENT,
    collisionRadius: 1.9,
    noseLocalX: 13,
    tailLocalX: -11,
    halfWidth: 1.3,
    bodyStyle: 'apfsdsRod',
    bodyMaterial: 'tungsten',
    masterAnchor: FLIGHT_MASTER_ANCHOR,
    trail: {
      fromX: -11,
      toX: -77,
      halfWidthStart: 2.5,
      halfWidthEnd: 0.4,
      color: SC_ACCENT,
      coreColor: '#E0F2FE',
      kind: 'tracer',
      speedLines: true,
    },
  },
  'heavy-cannon': {
    weaponId: 'heavy-cannon',
    name: '重炮攻坚榴弹',
    tracerColor: HC_ACCENT,
    accentColor: HC_ACCENT,
    collisionRadius: 3.8,
    noseLocalX: 10,
    tailLocalX: -7,
    halfWidth: 4.6,
    bodyStyle: 'heavyShell',
    bodyMaterial: 'steelDark',
    masterAnchor: FLIGHT_MASTER_ANCHOR,
    trail: {
      fromX: -7,
      toX: -34,
      halfWidthStart: 5.8,
      halfWidthEnd: 2.2,
      color: HC_ACCENT,
      coreColor: '#FEF08A',
      kind: 'flameSmoke',
      puffs: [
        { x: -20, y: -1.2, r: 4.2, alpha: 0.3 },
        { x: -29, y: 1.4, r: 5.4, alpha: 0.24 },
        { x: -39, y: -0.8, r: 6.4, alpha: 0.18 },
        { x: -49, y: 1.8, r: 7.0, alpha: 0.12 },
        { x: -58, y: -0.6, r: 7.4, alpha: 0.07 },
      ],
    },
  },
};

/** 按当前每格像素数（默认 40px/格）推荐的游戏内绘制缩放（屏幕像素 / 母版单位） */
export function recommendedFlightScale(pixelsPerCell = 40): number {
  const ratio = pixelsPerCell > 0 ? pixelsPerCell / 40 : 1;
  return 0.48 * ratio;
}

/* ───────────────────────── 坐标换算辅助 ───────────────────────── */

/** 静态弹药局部坐标 → 指定边长正方形贴图上的像素坐标 */
export function localToRoundTexture(
  point: Vec2Tuple,
  pixelSize: number = ROUND_TEXTURE_SIZE,
): { x: number; y: number } {
  const unit = pixelSize / ROUND_MASTER_SIZE;
  return {
    x: (ROUND_MASTER_ORIGIN[0] + point[0]) * unit,
    y: (ROUND_MASTER_ORIGIN[1] + point[1]) * unit,
  };
}

/** 飞行弹丸局部坐标（相对质心锚点）→ 指定尺寸贴图上的像素坐标 */
export function localToFlightTexture(
  point: Vec2Tuple,
  pixelWidth: number = FLIGHT_TEXTURE_WIDTH,
  pixelHeight: number = FLIGHT_TEXTURE_HEIGHT,
): { x: number; y: number } {
  const unit = pixelWidth / FLIGHT_MASTER_WIDTH;
  return {
    x: (FLIGHT_MASTER_ANCHOR[0] + point[0]) * unit,
    y: (FLIGHT_MASTER_ANCHOR[1] + point[1]) * (pixelHeight / FLIGHT_MASTER_HEIGHT),
  };
}
