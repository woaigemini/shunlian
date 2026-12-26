/**
 * 炮台转盘探测器美术建模层（纯几何 / 材质数据，零 DOM、零外部资产依赖）
 *
 * 对应 src/turret/detector.ts 的两种探测器规格（红外 / 雷达）与「装在炮台转盘上」的安装方式，
 * 沿用底盘 / 武器 / 基地同一套「精密沙盘」美术规范：
 * - 材质色板完全一致（结构暗部 #0B1424、机械蓝灰 #1B2940 / #2E4364、陶瓷装甲 #C7D3E4 / #8EA0BA、
 *   高光 #EDF3FB、深接缝 #07101E）；器件识别色只落在发光件上：
 *   红外 = 热成像琥珀橙（#FF7A2F / #FDBA74 / #FFF1E0），雷达 = 电波青（#22D3EE / #67E8F9 / #ECFEFF）；
 * - 直线切面 / FACET：底座与外壳都是 45° 切角矩形，只有回转天线盘、镜头、铆钉等回转件才用圆；
 * - 母版 64 × 64 px，锚点 (32, 32) = 探测器安装中心（回转枢轴），+X 为探测正前方（镜头 / 阵列朝向）；
 *   母版单位与底盘母版 1:1 同尺度（1 母版 px = 1 底盘母版 px，约 1/42 格），
 *   输出贴图默认 256 × 256（4× 母版 RGBA），器件在贴图中约占 96 px，细节清晰。
 *
 * 两种器件形态（与规格标定一一对应）：
 * - 红外探测器（0.08t / 0.010 PU / ±30° 扇扫 / 80 格）：轻量陶瓷扫描头 + 琥珀橙红外镜头 + 尾部散热鳍片 +
 *   底座前端 ±30° 扇扫刻线（角度直接取自 INFRARED_DETECTOR_SPEC.halfAngleDeg）；无 IFF 天线；
 * - 雷达探测器（0.20t / 0.025 PU / 360° 圆波 / 60 格 / 带 IFF）：更大更重的八角底座 + 8 段陶瓷外环 +
 *   四段式青辉光环 + 中央发射阵 + 8 向阵元刻度（体量与质量差对应，明显比红外厚重）。
 *
 * 安装方式（与「探测器在炮台转盘上、通过转盘一起存在」一致）：
 * - 探测器不绑在某座炮塔上：固定在共用转动平台正前方外缘（转盘局部 +X 方向的盘缘卡座上），
 *   随转盘一起回转（转盘转多少度，探测器朝向跟着转多少度）；
 * - 安装位置 = 平台半径 + 重型护环外扩量 + 安装内缩量 3.0：底座后半压在转盘盘缘、前半探出盘缘，
 *   最内侧边缘仍避开全部炮塔接口座圈（四类底盘均留净空）。
 */

import { CHASSIS_MODELS, type ChassisId } from '../chassis/chassisModel';
import { INFRARED_DETECTOR_SPEC, RADAR_DETECTOR_SPEC } from '../turret/detector';

export type DetectorVec2 = readonly [number, number];

/** 探测器美术种类（与 DetectorKind 字面量一致） */
export type DetectorArtKind = 'infrared' | 'radar';

/** 母版边长（px）：64 × 64，与底盘母版 1:1 同尺度 */
export const DETECTOR_ART_MASTER_SIZE = 64;
/** 母版锚点：探测器安装中心（回转枢轴），对应母版几何中心 */
export const DETECTOR_ART_ANCHOR: DetectorVec2 = [32, 32];
/** 烘焙贴图默认边长：4× 母版 */
export const DETECTOR_ART_TEXTURE_SIZE = 256;
export const DETECTOR_ART_TEXTURE_SCALE = DETECTOR_ART_TEXTURE_SIZE / DETECTOR_ART_MASTER_SIZE;
/** 安装内缩量（母版 px）：探测器锚点相对「平台外沿」再向外探出的距离 */
export const DETECTOR_ART_MOUNT_INSET = 3.0;
/** 重型坦克转动平台叠甲护环的外扩量（母版 px，与 chassisTexture.paintPlatformArmorRim 一致） */
export const DETECTOR_PLATFORM_ARMOR_RIM_EXTRA = 2.75;

/** 固定材质色板（与底盘 / 武器 / 基地同一套精密沙盘色系，另加两种器件的识别发光色） */
export const DETECTOR_ART_PALETTE = {
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /** 红外：热成像琥珀橙 */
  irLens: '#FF7A2F',
  irGlow: '#FDBA74',
  irCore: '#FFF1E0',
  irDeep: '#7C2D12',
  /** 雷达：电波青 */
  radarDish: '#22D3EE',
  radarGlow: '#67E8F9',
  radarCore: '#ECFEFF',
  radarDeep: '#0E7490',
} as const;

/** 共用底座（转盘卡座）规格：45° 切角矩形 + 左右夹持耳 + 四角铆钉 */
export interface DetectorBaseModel {
  readonly halfW: number;
  readonly halfH: number;
  readonly cut: number;
  /** 左右夹持耳沿 Y 向外凸出的量 */
  readonly clampLug: number;
  /** 夹持耳沿 X 的半长 */
  readonly clampHalfW: number;
  /** 四角铆钉相对角点的内缩量 */
  readonly rivetInset: number;
  readonly rivetRadius: number;
}

export interface InfraredDetectorArtModel {
  readonly kind: 'infrared';
  readonly id: string;
  readonly name: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly base: DetectorBaseModel;
  /** 陶瓷扫描头外壳（切角矩形） */
  readonly hood: { readonly centerX: number; readonly halfW: number; readonly halfH: number; readonly cut: number };
  /** 前端红外镜头（切角窗口 + 同心镜头环） */
  readonly lens: {
    readonly centerX: number;
    readonly halfW: number;
    readonly halfH: number;
    readonly cut: number;
    readonly ringRadius: number;
    readonly hotRadius: number;
  };
  /** 尾部散热鳍片 */
  readonly coolingFins: {
    readonly count: number;
    readonly fromX: number;
    readonly toX: number;
    readonly halfSpanY: number;
    readonly thickness: number;
  };
  /** 底座前端扇扫刻线：张角 = 红外规格半角（±30°） */
  readonly scanFan: { readonly originX: number; readonly length: number; readonly halfAngleDeg: number };
  /** 状态指示灯（琥珀橙） */
  readonly statusLed: { readonly x: number; readonly y: number; readonly radius: number };
  /** 器件外接矩形（相对锚点，母版 px） */
  readonly footprint: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  /** 器件最远角点到锚点的距离（母版 px）：转盘回转时扫过的最大半径 */
  readonly sweptRadius: number;
  readonly designNote: string;
}

export interface RadarDetectorArtModel {
  readonly kind: 'radar';
  readonly id: string;
  readonly name: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly base: DetectorBaseModel;
  /** 回转天线盘：8 段陶瓷外环 + 机械内盘 */
  readonly dish: {
    readonly centerX: number;
    readonly outerRadius: number;
    readonly innerRadius: number;
    readonly segments: number;
    readonly gapDeg: number;
    readonly rivetRadius: number;
  };
  /** 内盘 8 向阵元刻度 */
  readonly ticks: { readonly count: number; readonly innerRadius: number; readonly outerRadius: number };
  /** 十字馈线（0° / 90° / 180° / 270°） */
  readonly struts: { readonly count: number; readonly width: number };
  /** 四段式青辉光环（与基地反应堆光环同语言） */
  readonly emitters: { readonly arcs: number; readonly arcRadius: number; readonly spanDeg: number; readonly width: number };
  /** 中央发射阵（穹顶 + 高热芯） */
  readonly emitterCore: { readonly radius: number; readonly hotRadius: number; readonly coreDotRadius: number };
  /** 尾部馈电 / IFF 应答机接线舱 */
  readonly connector: { readonly centerX: number; readonly halfW: number; readonly halfH: number; readonly cut: number };
  /** 状态指示灯（电波青） */
  readonly statusLed: { readonly x: number; readonly y: number; readonly radius: number };
  readonly footprint: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly sweptRadius: number;
  readonly designNote: string;
}

export type DetectorArtModel = InfraredDetectorArtModel | RadarDetectorArtModel;

function footprintOf(base: DetectorBaseModel): InfraredDetectorArtModel['footprint'] {
  const halfY = base.halfH + base.clampLug;
  return { minX: -base.halfW, maxX: base.halfW, minY: -halfY, maxY: halfY };
}

function sweptRadiusOf(fp: InfraredDetectorArtModel['footprint']): number {
  return Math.hypot(Math.max(Math.abs(fp.minX), Math.abs(fp.maxX)), Math.max(Math.abs(fp.minY), Math.abs(fp.maxY)));
}

const INFRARED_BASE: DetectorBaseModel = {
  halfW: 7.6,
  halfH: 6.6,
  cut: 2.0,
  clampLug: 0.9,
  clampHalfW: 3.4,
  rivetInset: 1.55,
  rivetRadius: 0.85,
};

const RADAR_BASE: DetectorBaseModel = {
  halfW: 8.8,
  halfH: 8.2,
  cut: 2.4,
  clampLug: 0.9,
  clampHalfW: 3.8,
  rivetInset: 1.75,
  rivetRadius: 0.9,
};

const infraredFootprint = footprintOf(INFRARED_BASE);
const radarFootprint = footprintOf(RADAR_BASE);

/** 红外探测器模型（轻量陶瓷扫描头 + 琥珀橙镜头 + ±30° 扇扫刻线） */
export const INFRARED_DETECTOR_ART: InfraredDetectorArtModel = Object.freeze({
  kind: 'infrared',
  id: INFRARED_DETECTOR_SPEC.id,
  name: '红外探测器',
  nameEn: 'INFRARED SCANNER',
  accent: DETECTOR_ART_PALETTE.irLens,
  base: INFRARED_BASE,
  hood: { centerX: -0.2, halfW: 5.4, halfH: 4.9, cut: 1.7 },
  lens: { centerX: 3.25, halfW: 1.95, halfH: 3.15, cut: 1.25, ringRadius: 1.45, hotRadius: 0.62 },
  coolingFins: { count: 5, fromX: -5.3, toX: -1.9, halfSpanY: 3.4, thickness: 0.85 },
  scanFan: {
    originX: 5.45,
    length: 2.05,
    halfAngleDeg: INFRARED_DETECTOR_SPEC.halfAngleDeg,
  },
  statusLed: { x: -4.35, y: -3.75, radius: 0.72 },
  footprint: infraredFootprint,
  sweptRadius: sweptRadiusOf(infraredFootprint),
  designNote:
    '轻量陶瓷扫描头：45° 切角陶瓷外壳 + 琥珀橙红外镜头（同心镜头环 + 高热芯）+ 尾部 5 片散热鳍片 + 底座前端 ±30° 扇扫刻线（角度取自 halfAngleDeg）；体量明显小于雷达，对应 0.08t / 0.010 PU。',
});

/** 雷达探测器模型（更大更重的八角底座 + 8 段陶瓷外环 + 四段青辉光环 + 中央发射阵） */
export const RADAR_DETECTOR_ART: RadarDetectorArtModel = Object.freeze({
  kind: 'radar',
  id: RADAR_DETECTOR_SPEC.id,
  name: '雷达探测器',
  nameEn: 'RADAR ARRAY',
  accent: DETECTOR_ART_PALETTE.radarDish,
  base: RADAR_BASE,
  dish: { centerX: 0.9, outerRadius: 6.9, innerRadius: 5.3, segments: 8, gapDeg: 4.0, rivetRadius: 0.72 },
  ticks: { count: 8, innerRadius: 4.15, outerRadius: 5.1 },
  struts: { count: 4, width: 0.9 },
  emitters: { arcs: 4, arcRadius: 3.5, spanDeg: 54, width: 1.6 },
  emitterCore: { radius: 2.2, hotRadius: 1.45, coreDotRadius: 0.7 },
  connector: { centerX: -6.95, halfW: 1.65, halfH: 2.55, cut: 0.8 },
  statusLed: { x: -6.9, y: 4.95, radius: 0.72 },
  footprint: radarFootprint,
  sweptRadius: sweptRadiusOf(radarFootprint),
  designNote:
    '厚重全向阵列：更大八角底座 + 8 段陶瓷外环（每段 41°、留 4° 缝）+ 机械内盘 8 向阵元刻度 + 十字馈线 + 四段式青辉光环 + 中央发射穹顶 + 尾部馈电 / IFF 应答机舱；体量大于红外，对应 0.20t / 0.025 PU 与 360° 圆波。',
});

export const DETECTOR_ART_MODELS: Readonly<Record<DetectorArtKind, DetectorArtModel>> = Object.freeze({
  infrared: INFRARED_DETECTOR_ART,
  radar: RADAR_DETECTOR_ART,
});

export const DETECTOR_ART_ORDER: readonly DetectorArtKind[] = ['infrared', 'radar'];

export function detectorArtModelOf(kind: DetectorArtKind): DetectorArtModel {
  return DETECTOR_ART_MODELS[kind];
}

/* ───────────────────────── 转盘安装位置 ───────────────────────── */

export interface DetectorPlatformMount {
  readonly chassisId: ChassisId;
  /** 转盘回转中心（车体中心，底盘母版坐标） */
  readonly platformCenter: DetectorVec2;
  /** 转盘盘面半径（母版 px） */
  readonly platformRadius: number;
  /** 重型叠甲护环外扩量（母版 px；非重型为 0） */
  readonly rimExtra: number;
  /** 探测器锚点在转盘局部坐标中的位置（随转盘一起旋转；+X 为转盘正前方） */
  readonly offset: DetectorVec2;
  /** 探测器锚点到转盘中心的距离 */
  readonly radiusFromPlatformCenter: number;
  /** 探测器最内侧边缘到转盘中心的距离 */
  readonly innerEdgeRadius: number;
  /** 最内侧边缘相对全部炮塔接口座圈最前外沿（沿转盘 +X）的净空（> 0 表示不压座圈） */
  readonly innerClearance: number;
}

/** 两种探测器中沿 X 向后伸出最多的半长（用于净空校验） */
const DETECTOR_MAX_BACK_REACH = Math.max(
  Math.abs(INFRARED_DETECTOR_ART.footprint.minX),
  Math.abs(RADAR_DETECTOR_ART.footprint.minX),
);

/**
 * 某底盘转动平台上的探测器安装位置：
 * 固定在转盘正前方（+X）盘缘卡座上，锚点距转盘中心 = 平台半径 + 护环外扩 + 安装内缩 3.0；
 * 底座后半压在盘缘、前半探出盘缘，随转盘整体回转（platformRotation）；
 * 探测器沿转盘 +X 居中布置，其最内侧边缘（x = innerEdgeRadius）位于全部炮塔接口座圈最前外沿之外。
 */
export function detectorPlatformMount(chassisId: ChassisId): DetectorPlatformMount {
  const model = CHASSIS_MODELS[chassisId];
  const pf = model.platform;
  const rimExtra = pf.armoredRim ? DETECTOR_PLATFORM_ARMOR_RIM_EXTRA : 0;
  const radiusFromPlatformCenter = pf.radius + rimExtra + DETECTOR_ART_MOUNT_INSET;
  const innerEdgeRadius = radiusFromPlatformCenter - DETECTOR_MAX_BACK_REACH;
  const maxInterfaceReachX = model.interfaces.reduce(
    (max, iface) => Math.max(max, iface.x + iface.diameter / 2),
    0,
  );
  return {
    chassisId,
    platformCenter: [pf.x, pf.y],
    platformRadius: pf.radius,
    rimExtra,
    offset: [pf.x + radiusFromPlatformCenter, pf.y],
    radiusFromPlatformCenter,
    innerEdgeRadius,
    innerClearance: innerEdgeRadius - maxInterfaceReachX,
  };
}

/** 把探测器锚点局部坐标（母版 px，原点 = 安装中心）换算成贴图像素坐标 */
export function localToDetectorTexture(
  point: DetectorVec2,
  pixelSize: number = DETECTOR_ART_TEXTURE_SIZE,
): { x: number; y: number } {
  const k = pixelSize / DETECTOR_ART_MASTER_SIZE;
  return {
    x: (point[0] + DETECTOR_ART_ANCHOR[0]) * k,
    y: (point[1] + DETECTOR_ART_ANCHOR[1]) * k,
  };
}
