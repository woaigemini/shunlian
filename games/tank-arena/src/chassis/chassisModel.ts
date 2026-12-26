/**
 * 四种底盘的 2D 模型（建模层）
 *
 * 所有几何数据都在 128 × 128 母版坐标中定义：
 * - 原点 (0, 0) 为母版中心，对应贴图中的 (64, 64)
 * - 车头朝 +X（右），+Y 向下，左右关于 X 轴镜像
 * - 长度沿 X，宽度沿 Y
 *
 * 美术方向【直线切面 / FACET】：
 * - 车体骨架、装甲甲板、装甲板、裙甲、格栅、排气口、轮胎全部由直线段多边形构成
 *   （切角 / 斜切面），轮廓 radius 恒为 0，不使用胶囊、椭圆、蛋形等弧线轮廓；
 * - 造型语言为“方盒 / 对称规则”：车体骨架与装甲甲板都是四角 45° 切角的矩形，
 *   关于 X 轴（左右）与 Y 轴（前后）严格对称；装甲板同样是等宽切角矩形，不画楔形尖头；
 * - 履带为 45° 切角矩形履带舱（paintTrack 用切角多边形绘制），整段落在暗色骨架
 *   轮廓（chassisHull）的侧翼走廊内，长度明显短于车体（首尾留出翼子板余量），
 *   不超出底盘；裙甲分段对称压在外侧，主动轮 / 诱导轮与履带板清晰可辨；
 * - 只有需要回转 / 承受滚动的机械件（能量核心、转动平台、炮台座圈、主动轮、
 *   轮毂、铆钉）才允许使用圆形。
 *
 * 本文件只描述“模型是什么”：轮廓、装甲板、履带 / 车轮、裙甲、格栅、排气口、
 * 核心、专门的转动平台与武器接口的位置；不包含任何 Canvas 绘制代码。
 */

import { CORE_POWER_PEAKS } from './corePower';
import {
  CHASSIS_TURRET_SLOT_COUNT,
  getTurretPlatformPlacement,
  getTurretSlotPlacement,
  type InterfaceSizeKind,
} from './mount';

export type ChassisId = 'armored-car' | 'light-tank' | 'medium-tank' | 'heavy-tank';

/** 母版局部坐标 [x, y] */
export type Vec2 = readonly [number, number];

export interface ChassisPeakInfo {
  /** 该底盘对应第几个动力峰（1–4） */
  peakIndex: 1 | 2 | 3 | 4;
  /** 峰值点的归一化核心规格 x */
  x: number;
  /** 峰值点动力 P(x)，单位 PU */
  power: number;
}

export interface TrackSpec {
  /** 履带组纵向中心（母版坐标，默认 0；为负表示略靠车尾） */
  x?: number;
  /** 单侧履带中心线的 |y|，另一侧自动镜像 */
  y: number;
  /** 履带总长（沿 X）；必须短于车体骨架长度并完整收于 chassisHull 内 */
  length: number;
  /** 履带总宽（沿 Y） */
  width: number;
  /** 履带板数量（用于生成纹理节奏） */
  lugs: number;
}

export interface WheelSpec {
  x: number;
  y: number;
  length: number;
  width: number;
  hubRadius: number;
}

export interface SkirtSpec {
  xStart: number;
  xEnd: number;
  /** 外侧边缘的 |y| */
  outerY: number;
  /** 裙甲板厚度（沿 Y） */
  thickness: number;
  /** 基础分段数量；装甲加厚时继续拆分 */
  pieces: number;
  /** 分段间隙；负值表示叠压 */
  gap: number;
  /** 切角尺寸（直线切面裙甲板的 45° 切角） */
  radius: number;
}

export interface GrilleSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  /** 百叶条数 */
  slats: number;
}

export interface ExhaustSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  style: 'slit' | 'port';
}

export type PlateTone = 'ceramic' | 'ceramicShade';

export interface PlateSpec {
  id: string;
  points: readonly Vec2[];
  /** 切角圆弧半径；直线切面设计固定为 0（尖角） */
  radius: number;
  tone: PlateTone;
}

/** 单个原生炮台座圈接口的几何规格（位置与尺寸倍率来自 ./mount 的新炮台机制） */
export interface TurretInterfaceSpec {
  /** 原生接口索引（0 = 主接口，1 = 副接口） */
  readonly slotIndex: number;
  readonly label: string;
  readonly interfaceSize: InterfaceSizeKind;
  /** 尺寸倍率：主接口 1.0，副接口 0.72 */
  readonly sizeScale: number;
  readonly x: number;
  readonly y: number;
  /** 座圈外法兰直径（母版单位）：副接口 = 主接口 × sizeScale */
  readonly diameter: number;
  /** 固定法兰螺栓数 */
  readonly bolts: number;
  /** 是否带外圈装甲护环（重型坦克主/副接口均带） */
  readonly armoredCollar: boolean;
}

/** 车轮滚动运动学（纯滚动无滑移：线位移 s = wheelRotation·R + treadOffset，轮毂转角 θ = s / R） */
export function computeWheelMotion(
  wheel: Pick<WheelSpec, 'length'>,
  wheelRotation: number,
  treadOffset: number,
): { travel: number; hubAngle: number } {
  const radius = Math.max(0.5, wheel.length / 2);
  const travel = wheelRotation * radius + treadOffset;
  return { travel, hubAngle: travel / radius };
}

/** 履带/主动轮运动学：给定等效滚动位移（母版像素），主动轮转角 θ = s / R */
export function computeTrackMotion(
  track: TrackSpec,
  treadOffset: number,
  wheelRotation = 0,
): { beltShift: number; sprocketAngle: number; endRadius: number } {
  const endRadius = Math.max(0.5, (track.width / 2) * 0.66);
  const beltShift = treadOffset + wheelRotation * track.width;
  return { beltShift, sprocketAngle: beltShift / endRadius, endRadius };
}

/** 专门的转动平台规格：承载炮塔接口，作为独立图层绕 (x, y) 回转 */
export interface TurretPlatformSpec {
  /** 平台回转中心（局部坐标） */
  readonly x: number;
  readonly y: number;
  /** 平台回转半径（母版单位）：所有炮塔接口座圈都落在该圆内 */
  readonly radius: number;
  /** 是否带外圈叠甲护环（重型坦克） */
  readonly armoredRim: boolean;
}

function buildNativeInterfaces(
  id: ChassisId,
  hullLen: number,
  hullWid: number,
  mainDiameter: number,
  armoredCollar: boolean,
): TurretInterfaceSpec[] {
  const count = CHASSIS_TURRET_SLOT_COUNT[id];
  const out: TurretInterfaceSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const p = getTurretSlotPlacement(i, count, hullLen, hullWid);
    out.push({
      slotIndex: i,
      label: i === 0 ? '主炮接口' : '副炮接口',
      interfaceSize: p.interfaceSize,
      sizeScale: p.sizeScale,
      x: p.x,
      y: p.y,
      diameter: mainDiameter * p.sizeScale,
      bolts: p.interfaceSize === 'small' ? 6 : 8,
      armoredCollar,
    });
  }
  return out;
}

function buildPlatform(
  id: ChassisId,
  hullLen: number,
  hullWid: number,
  armoredRim: boolean,
): TurretPlatformSpec {
  const count = CHASSIS_TURRET_SLOT_COUNT[id];
  const p = getTurretPlatformPlacement(count, hullLen, hullWid);
  return { x: p.x, y: p.y, radius: p.radius, armoredRim };
}

export interface ChassisModel {
  id: ChassisId;
  name: string;
  nameEn: string;
  keywords: readonly string[];
  accent: string;
  accentName: string;
  /** 车体主装甲甲板尺寸（长 × 宽）；也是传入 getTurretSlotPlacement 的 hullLen / hullWid */
  size: { length: number; width: number };
  peak: ChassisPeakInfo;
  core: { x: number; y: number; diameter: number };
  /** 主接口兼容别名（等价于 interfaces[0]） */
  mount: { x: number; y: number; diameter: number; notches: 4 };
  /** 原生炮台接口列表（装甲车/轻坦 1 个大接口；中坦/重坦 左大主接口 + 右小副接口，共用一块转动平台） */
  interfaces: readonly TurretInterfaceSpec[];
  /** 专门的转动平台（独立图层，可绕自身中心整体回转，承载全部炮塔接口） */
  platform: TurretPlatformSpec;
  tracks: readonly TrackSpec[];
  wheels: readonly WheelSpec[];
  skirt: SkirtSpec | null;
  /** 暗色机械骨架 / 全车最外轮廓（直线切面多边形，radius = 0） */
  chassisHull: { points: readonly Vec2[]; radius: number };
  /** 陶瓷主装甲甲板（直线切面多边形，完整覆盖转动平台与核心底座） */
  armorHull: { points: readonly Vec2[]; radius: number };
  plates: readonly PlateSpec[];
  grilles: readonly GrilleSpec[];
  exhausts: readonly ExhaustSpec[];
  frontStripe: { fromX: number; toX: number; width: number } | null;
  coreCrown: boolean;
  mountCollar: boolean;
  skirtAccent: boolean;
}

export const CHASSIS_MASTER_SIZE = 128;
export const CHASSIS_ANCHOR: Vec2 = [64, 64];

/** 核心显示直径：D = 13 + 15x（x 为归一化核心规格，范围 0–1；缩小显示尺寸，避免核心与光环占满车体） */
export const CORE_DIAMETER_BASE = 13;
export const CORE_DIAMETER_GAIN = 15;

export function coreDiameterForSpec(specX: number): number {
  const x = Math.min(Math.max(specX, 0), 1);
  return CORE_DIAMETER_BASE + CORE_DIAMETER_GAIN * x;
}

function peak(index: 1 | 2 | 3 | 4): ChassisPeakInfo {
  const point = CORE_POWER_PEAKS[index - 1];
  return { peakIndex: index, x: point.x, power: point.power };
}

function mirrored(points: readonly Vec2[]): Vec2[] {
  return points.map(([x, y]) => [x, -y] as const);
}

function withMirrored(points: readonly Vec2[]): Vec2[] {
  return [...points, ...mirrored([...points].reverse())];
}

/** 方盒 / 对称规则轮廓：四角 45° 切角的矩形（左右、前后均严格对称，不画楔形尖头） */
function boxyHull(halfLen: number, halfWid: number, cut: number): Vec2[] {
  const c = Math.min(cut, halfLen * 0.45, halfWid * 0.45);
  return [
    [-halfLen + c, -halfWid],
    [halfLen - c, -halfWid],
    [halfLen, -halfWid + c],
    [halfLen, halfWid - c],
    [halfLen - c, halfWid],
    [-halfLen + c, halfWid],
    [-halfLen, halfWid - c],
    [-halfLen, -halfWid + c],
  ];
}

/** 方盒切角矩形装甲板：给定包围盒与 45° 切角尺寸，返回规则切角矩形多边形 */
function boxPlate(x0: number, y0: number, x1: number, y1: number, cut: number): Vec2[] {
  const c = Math.min(cut, (x1 - x0) * 0.45, (y1 - y0) * 0.45);
  return [
    [x0 + c, y0],
    [x1 - c, y0],
    [x1, y0 + c],
    [x1, y1 - c],
    [x1 - c, y1],
    [x0 + c, y1],
    [x0, y1 - c],
    [x0, y0 + c],
  ];
}

/* ───────────────────────── 01 装甲车（方盒切角 · 四轮对称外露） ───────────────────────── */

const ARMORED_CAR_PEAK = peak(1);

const armoredCar: ChassisModel = (() => {
  const size = { length: 82, width: 46 };
  const interfaces = buildNativeInterfaces('armored-car', size.length, size.width, 18, false);
  const main = interfaces[0];
  return {
    id: 'armored-car',
    name: '装甲车',
    nameEn: 'ARMORED CAR',
    keywords: ['方盒切角车体', '四轮对称外露', '单主转动平台'],
    accent: '#FACC15',
    accentName: '琥珀黄',
    size,
    peak: ARMORED_CAR_PEAK,
    core: { x: -24, y: 0, diameter: coreDiameterForSpec(ARMORED_CAR_PEAK.x) },
    mount: { x: main.x, y: main.y, diameter: main.diameter, notches: 4 },
    interfaces,
    platform: buildPlatform('armored-car', size.length, size.width, false),
    tracks: [],
    wheels: [
      { x: -20, y: -21.5, length: 19.5, width: 9.4, hubRadius: 3.85 },
      { x: 20, y: -21.5, length: 19.5, width: 9.4, hubRadius: 3.85 },
      { x: -20, y: 21.5, length: 19.5, width: 9.4, hubRadius: 3.85 },
      { x: 20, y: 21.5, length: 19.5, width: 9.4, hubRadius: 3.85 },
    ],
    skirt: null,
    chassisHull: { points: boxyHull(42.1, 20.6, 5.0), radius: 0 },
    armorHull: { points: boxyHull(39.5, 18.0, 4.0), radius: 0 },
    plates: [
      {
        id: 'nose',
        points: boxPlate(22.5, -11.5, 37.0, 11.5, 3.5),
        radius: 0,
        tone: 'ceramic',
      },
      {
        id: 'rear-cover',
        points: boxPlate(-38.2, -14.6, -14.4, 14.6, 3.0),
        radius: 0,
        tone: 'ceramicShade',
      },
    ],
    grilles: [],
    exhausts: [
      { x: -33.5, y: -9.0, width: 2.4, height: 3.6, style: 'slit' },
      { x: -33.5, y: 9.0, width: 2.4, height: 3.6, style: 'slit' },
    ],
    frontStripe: { fromX: 26.0, toX: 34.0, width: 2.4 },
    coreCrown: false,
    mountCollar: false,
    skirtAccent: false,
  };
})();

/* ───────────────────────── 02 轻型坦克（方盒切角 · 内收短履带） ───────────────────────── */

const LIGHT_TANK_PEAK = peak(2);

const lightTank: ChassisModel = (() => {
  const size = { length: 92, width: 54 };
  const interfaces = buildNativeInterfaces('light-tank', size.length, size.width, 22, false);
  const main = interfaces[0];
  return {
    id: 'light-tank',
    name: '轻型坦克',
    nameEn: 'LIGHT TANK',
    keywords: ['方盒切角车体', '内收短履带', '单主转动平台'],
    accent: '#A3E635',
    accentName: '青柠绿',
    size,
    peak: LIGHT_TANK_PEAK,
    core: { x: -28.2, y: 0, diameter: coreDiameterForSpec(LIGHT_TANK_PEAK.x) },
    mount: { x: main.x, y: main.y, diameter: main.diameter, notches: 4 },
    interfaces,
    platform: buildPlatform('light-tank', size.length, size.width, false),
    tracks: [{ x: 0, y: 26.4, length: 76, width: 7.8, lugs: 13 }],
    wheels: [],
    skirt: { xStart: -32, xEnd: 32, outerY: 31.0, thickness: 2.5, pieces: 2, gap: 2.6, radius: 1.3 },
    chassisHull: { points: boxyHull(48.8, 31.6, 5.0), radius: 0 },
    armorHull: { points: boxyHull(46.2, 21.2, 3.8), radius: 0 },
    plates: [
      {
        id: 'front-glacis',
        points: boxPlate(24.5, -14.5, 43.0, 14.5, 3.6),
        radius: 0,
        tone: 'ceramic',
      },
      {
        id: 'engine-deck',
        points: boxPlate(-45.0, -17.6, -17.0, 17.6, 3.4),
        radius: 0,
        tone: 'ceramicShade',
      },
    ],
    grilles: [
      { x: -38.8, y: -18.2, width: 5.4, height: 3.6, slats: 3 },
      { x: -38.8, y: 18.2, width: 5.4, height: 3.6, slats: 3 },
    ],
    exhausts: [],
    frontStripe: { fromX: 30.5, toX: 38.5, width: 2.2 },
    coreCrown: false,
    mountCollar: false,
    skirtAccent: true,
  };
})();

/* ───────────────────────── 03 中型坦克（方盒切角 · 双炮共平台 · 内收履带） ───────────────────────── */

const MEDIUM_TANK_PEAK = peak(3);

const mediumTank: ChassisModel = (() => {
  const size = { length: 120, width: 62 };
  const interfaces = buildNativeInterfaces('medium-tank', size.length, size.width, 24, false);
  const main = interfaces[0];
  return {
    id: 'medium-tank',
    name: '中型坦克',
    nameEn: 'MEDIUM TANK',
    keywords: ['方盒切角车体', '主副炮共平台', '内收履带'],
    accent: '#60A5FA',
    accentName: '钢青蓝',
    size,
    peak: MEDIUM_TANK_PEAK,
    core: { x: -37.5, y: 0, diameter: coreDiameterForSpec(MEDIUM_TANK_PEAK.x) },
    mount: { x: main.x, y: main.y, diameter: main.diameter, notches: 4 },
    interfaces,
    platform: buildPlatform('medium-tank', size.length, size.width, false),
    tracks: [{ x: 0, y: 36.0, length: 92, width: 7.8, lugs: 17 }],
    wheels: [],
    skirt: { xStart: -36, xEnd: 36, outerY: 40.7, thickness: 2.4, pieces: 3, gap: 2.6, radius: 1.3 },
    chassisHull: { points: boxyHull(60.8, 41.4, 5.2), radius: 0 },
    armorHull: { points: boxyHull(58.0, 31.0, 4.2), radius: 0 },
    plates: [
      {
        id: 'glacis',
        points: boxPlate(33.0, -18.0, 55.0, 18.0, 4.0),
        radius: 0,
        tone: 'ceramic',
      },
      {
        id: 'engine-deck',
        points: boxPlate(-57.0, -26.8, -26.8, 26.8, 3.6),
        radius: 0,
        tone: 'ceramicShade',
      },
    ],
    grilles: [
      { x: -38.0, y: -23.8, width: 8.0, height: 4.2, slats: 3 },
      { x: -38.0, y: 23.8, width: 8.0, height: 4.2, slats: 3 },
    ],
    exhausts: [],
    frontStripe: { fromX: 40.0, toX: 49.0, width: 2.4 },
    coreCrown: false,
    mountCollar: false,
    skirtAccent: true,
  };
})();

/* ───────────────────────── 04 重型坦克（方盒切角 · 双炮共平台 · 叠甲护环） ───────────────────────── */

const HEAVY_TANK_PEAK = peak(4);

const heavyTank: ChassisModel = (() => {
  const size = { length: 122, width: 68 };
  const interfaces = buildNativeInterfaces('heavy-tank', size.length, size.width, 28, false);
  const main = interfaces[0];
  return {
    id: 'heavy-tank',
    name: '重型坦克',
    nameEn: 'HEAVY TANK',
    keywords: ['方盒切角车体', '主副炮共平台', '叠甲转动平台'],
    accent: '#F97316',
    accentName: '熔铜橙',
    size,
    peak: HEAVY_TANK_PEAK,
    core: { x: -42.0, y: 0, diameter: coreDiameterForSpec(HEAVY_TANK_PEAK.x) },
    mount: { x: main.x, y: main.y, diameter: main.diameter, notches: 4 },
    interfaces,
    platform: buildPlatform('heavy-tank', size.length, size.width, true),
    tracks: [{ x: 0, y: 39.6, length: 98, width: 8.0, lugs: 18 }],
    wheels: [],
    skirt: { xStart: -38, xEnd: 38, outerY: 44.4, thickness: 2.6, pieces: 4, gap: 2.6, radius: 1.35 },
    chassisHull: { points: boxyHull(63.2, 45.2, 5.4), radius: 0 },
    armorHull: { points: boxyHull(60.4, 34.4, 4.4), radius: 0 },
    plates: [
      {
        id: 'front-nose',
        points: boxPlate(36.5, -20.5, 57.5, 20.5, 4.2),
        radius: 0,
        tone: 'ceramic',
      },
      {
        id: 'rear-deck',
        points: boxPlate(-59.4, -29.8, -29.4, 29.8, 4.0),
        radius: 0,
        tone: 'ceramicShade',
      },
    ],
    grilles: [
      { x: -42.0, y: -26.6, width: 8.0, height: 4.0, slats: 3 },
      { x: -42.0, y: 26.6, width: 8.0, height: 4.0, slats: 3 },
    ],
    exhausts: [
      { x: -56.6, y: -23.4, width: 4.4, height: 8.0, style: 'port' },
      { x: -56.6, y: 23.4, width: 4.4, height: 8.0, style: 'port' },
    ],
    frontStripe: { fromX: 43.0, toX: 52.0, width: 2.6 },
    coreCrown: true,
    mountCollar: true,
    skirtAccent: true,
  };
})();

/* ───────────────────────── 导出 ───────────────────────── */

export const CHASSIS_ORDER: readonly ChassisId[] = [
  'armored-car',
  'light-tank',
  'medium-tank',
  'heavy-tank',
];

export const CHASSIS_MODELS: Readonly<Record<ChassisId, ChassisModel>> = {
  'armored-car': armoredCar,
  'light-tank': lightTank,
  'medium-tank': mediumTank,
  'heavy-tank': heavyTank,
};

export function getChassisModel(id: ChassisId): ChassisModel {
  return CHASSIS_MODELS[id];
}

/** 母版局部坐标 → 贴图像素坐标（pixelSize 为目标贴图边长） */
export function localToTexture(
  point: Vec2,
  pixelSize: number,
): { x: number; y: number } {
  const unit = pixelSize / CHASSIS_MASTER_SIZE;
  return {
    x: (CHASSIS_ANCHOR[0] + point[0]) * unit,
    y: (CHASSIS_ANCHOR[1] + point[1]) * unit,
  };
}

export { withMirrored, mirrored };
