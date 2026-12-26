/**
 * 四种武器的 2D 建模层（纯几何数据，零 DOM、零外部目录依赖）
 *
 * 只描述“武器本体”（炮尾、复进机构、防盾/夹环、身管、制退器、散热孔、弹箱等），
 * 不包含炮塔外壳——武器与炮塔外壳分离，后续可叠加在炮塔或通用座圈上。
 *
 * 坐标约定：
 * - 局部坐标原点 (0, 0) = 座圈旋转中心（挂载枢轴）；
 * - +X 为炮口指向（正前方），+Y 为侧向（俯视下方）；
 * - 母版画布 128 × 128，枢轴在母版上的位置为 WEAPON_ANCHOR = (56, 64)，
 *   为前向长身管留出充足画布余量；
 * - 后坐动画：group = 'recoil' 的部件整体沿 -X 平移 recoil × recoilTravel，
 *   group = 'fixed' 的部件（防盾、座耳、导筒等）保持不动。
 *
 * 尺寸与口径对齐 ./catalog 中的 WeaponSpec，但模型本身不依赖任何外部模块。
 */

import type { WeaponKind } from './types';
import { WEAPON_CATALOG, WEAPON_ORDER } from './catalog';

export type WeaponVec2 = readonly [number, number];

/** 材质色阶（与精密沙盘风格一致的色板键名） */
export type WeaponTone = 'structure' | 'mechanical' | 'mechanicalHi' | 'ceramic' | 'ceramicShade';

/** 部件分组：fixed 固定在座圈/防盾上，recoil 随后坐滑动 */
export type WeaponPartGroup = 'fixed' | 'recoil';

/** 圆角矩形块（局部坐标为中心点 x/y） */
export interface WeaponBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r: number;
  readonly tone: WeaponTone;
  readonly group: WeaponPartGroup;
}

/** 身管分段（局部 X 区间内的梯形圆角段，宽度沿身管可轻微收锥） */
export interface WeaponBarrelSegment {
  readonly fromX: number;
  readonly toX: number;
  readonly halfWidthStart: number;
  readonly halfWidthEnd: number;
  readonly tone: WeaponTone;
}

/** 加固箍环 / 接缝环（局部 X 位置的一道环带） */
export interface WeaponBand {
  readonly x: number;
  readonly halfHeight: number;
  readonly width: number;
  readonly group: WeaponPartGroup;
}

/** 枪管护筒散热孔阵列（多排圆孔） */
export interface WeaponVentSpec {
  readonly fromX: number;
  readonly toX: number;
  readonly rows: readonly number[];
  readonly radius: number;
  readonly count: number;
}

/** 炮口装置（制退器 / 助退消焰器） */
export interface WeaponMuzzleDevice {
  readonly fromX: number;
  readonly toX: number;
  readonly halfHeight: number;
  readonly radius: number;
  /** 侧向泄气孔数量 */
  readonly ports: number;
  readonly style: 'compensator' | 'baffle' | 'heavy';
}

/** 侧挂弹箱与弹链（机枪特征件） */
export interface WeaponAmmoSpec {
  readonly box: WeaponBox;
  /** 弹链衔接带的局部中心 Y */
  readonly beltY: number;
  readonly beltFromX: number;
  readonly beltCount: number;
  readonly beltPitch: number;
}

/** 复进机筒 / 导气筒（细长圆角金属筒） */
export interface WeaponChannel {
  readonly fromX: number;
  readonly toX: number;
  readonly y: number;
  readonly halfWidth: number;
  readonly tone: WeaponTone;
  readonly group: WeaponPartGroup;
}

/** 准星 / 照门凸耳 */
export interface WeaponSight {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly group: WeaponPartGroup;
}

/** 陶瓷防盾 / 固定夹环 */
export interface WeaponMantlet {
  readonly fromX: number;
  readonly toX: number;
  readonly halfHeight: number;
  readonly radius: number;
  readonly tone: WeaponTone;
  /** 是否叠加一圈外扩厚装甲边（重炮特征） */
  readonly heavyRim?: boolean;
}

/** 单个武器的完整 2D 模型 */
export interface WeaponModel {
  readonly id: WeaponKind;
  readonly name: string;
  readonly nameEn: string;
  readonly caliberMm: number;
  /** 材质特征简述 */
  readonly feature: string;
  /** 常规状态下母版尺寸（长 × 宽，不含阴影柔边） */
  readonly size: { length: number; width: number };
  /** 座圈参考直径（母版单位）：适配通用座圈 Ø22 / 26 / 32 / 38 中的一档作视觉参考 */
  readonly seatRingDiameter: number;
  /** 炮口端面中心（局部坐标，常态 recoil = 0） */
  readonly muzzle: WeaponVec2;
  /** 膛口直径（母版单位） */
  readonly boreDiameter: number;
  /** recoil = 1 时的后坐位移（母版单位） */
  readonly recoilTravel: number;
  readonly mantlet: WeaponMantlet;
  readonly barrels: readonly WeaponBarrelSegment[];
  readonly boxes: readonly WeaponBox[];
  readonly channels: readonly WeaponChannel[];
  readonly bands: readonly WeaponBand[];
  readonly muzzleDevice: WeaponMuzzleDevice;
  readonly vents?: WeaponVentSpec;
  readonly ammo?: WeaponAmmoSpec;
  readonly sights: readonly WeaponSight[];
  /** 铆钉：[x, y, group] */
  readonly rivets: readonly (readonly [number, number, WeaponPartGroup])[];
}

export const WEAPON_MASTER_SIZE = 128;
export const WEAPON_ANCHOR: WeaponVec2 = [56, 64];
export const WEAPON_TEXTURE_SIZE = 256;
export const WEAPON_TEXTURE_SCALE = WEAPON_TEXTURE_SIZE / WEAPON_MASTER_SIZE;

function box(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  tone: WeaponTone,
  group: WeaponPartGroup = 'recoil',
): WeaponBox {
  return { x, y, w, h, r, tone, group };
}

const machineGun: WeaponModel = {
  id: 'machine-gun',
  name: WEAPON_CATALOG['machine-gun'].name,
  nameEn: 'HEAVY MACHINE GUN 12.7',
  caliberMm: WEAPON_CATALOG['machine-gun'].caliberMm,
  feature: '矩形机匣 · 双排散热孔护筒 · 侧挂弹箱与黄铜弹链 · 助退消焰口',
  size: { length: 72.5, width: 23.8 },
  seatRingDiameter: 22,
  muzzle: [50, 0],
  boreDiameter: 2.0,
  recoilTravel: 1.6,
  mantlet: { fromX: -1.5, toX: 4.5, halfHeight: 5.7, radius: 1.8, tone: 'ceramicShade' },
  barrels: [
    { fromX: -1, toX: 33, halfWidthStart: 4.4, halfWidthEnd: 4.2, tone: 'ceramic' },
    { fromX: 32.4, toX: 45, halfWidthStart: 1.9, halfWidthEnd: 1.75, tone: 'mechanical' },
  ],
  boxes: [
    // 固定座耳轭架（被机匣覆盖中部，上下露出耳轴）
    box(0, 0, 12, 19, 3.5, 'mechanical', 'fixed'),
    // 机匣与尾板
    box(-9, 0, 21, 13, 2.5, 'mechanical', 'recoil'),
    box(-9.5, 0, 17, 6.8, 1.8, 'ceramicShade', 'recoil'),
    box(-20.5, 0, 4, 12.5, 1.5, 'mechanical', 'recoil'),
    // 拉机柄凸块与折叠提把
    box(-6, -7.2, 4.5, 1.8, 0.6, 'mechanicalHi', 'recoil'),
    box(24, -5.3, 7.5, 1.6, 0.6, 'mechanical', 'recoil'),
  ],
  channels: [],
  bands: [{ x: 41.5, halfHeight: 2.5, width: 1.6, group: 'recoil' }],
  muzzleDevice: { fromX: 44, toX: 50, halfHeight: 2.7, radius: 1.2, ports: 2, style: 'compensator' },
  vents: { fromX: 6.5, toX: 29.5, rows: [-2.0, 2.0], radius: 1.05, count: 8 },
  ammo: {
    box: box(-10, 10.6, 13, 7.4, 1.8, 'ceramicShade', 'recoil'),
    beltY: 6.4,
    beltFromX: -14.8,
    beltCount: 5,
    beltPitch: 2.0,
  },
  sights: [{ x: 42.5, y: -4.5, w: 1.6, h: 3.2, group: 'recoil' }],
  rivets: [
    [0, -8.5, 'fixed'],
    [0, 8.5, 'fixed'],
    [-17.5, -4.4, 'recoil'],
    [-17.5, 4.4, 'recoil'],
    [-2.5, -4.4, 'recoil'],
    [-2.5, 4.4, 'recoil'],
  ],
};

const lightCannon: WeaponModel = {
  id: 'light-cannon',
  name: WEAPON_CATALOG['light-cannon'].name,
  nameEn: 'LIGHT CANNON 25MM',
  caliberMm: WEAPON_CATALOG['light-cannon'].caliberMm,
  feature: '陶瓷防盾 · 双侧复进机筒 · 紧凑锥形身管 · 双室炮口制退器',
  size: { length: 76, width: 25.2 },
  seatRingDiameter: 26,
  muzzle: [52, 0],
  boreDiameter: 2.8,
  recoilTravel: 3.0,
  mantlet: { fromX: -4, toX: 11, halfHeight: 8.2, radius: 3, tone: 'ceramic' },
  barrels: [
    { fromX: -4, toX: 45, halfWidthStart: 3.7, halfWidthEnd: 2.7, tone: 'ceramicShade' },
  ],
  boxes: [
    box(-12, 0, 20, 10.8, 2.4, 'mechanical', 'recoil'),
    box(-22.5, 0, 3, 8.4, 1.2, 'mechanicalHi', 'recoil'),
    // 防盾后部托架滑块（固定）
    box(-6.5, -6.8, 3.5, 3.2, 1, 'mechanicalHi', 'fixed'),
    box(-6.5, 6.8, 3.5, 3.2, 1, 'mechanicalHi', 'fixed'),
  ],
  channels: [
    { fromX: -14, toX: 0, y: -10.6, halfWidth: 2.0, tone: 'mechanicalHi', group: 'fixed' },
    { fromX: -14, toX: 0, y: 10.6, halfWidth: 2.0, tone: 'mechanicalHi', group: 'fixed' },
  ],
  bands: [
    { x: 19.5, halfHeight: 3.45, width: 1.8, group: 'recoil' },
    { x: 36, halfHeight: 3.05, width: 1.4, group: 'recoil' },
  ],
  muzzleDevice: { fromX: 44, toX: 52, halfHeight: 4.0, radius: 1.6, ports: 2, style: 'baffle' },
  sights: [],
  rivets: [
    [-19, -3.4, 'recoil'],
    [-19, 3.4, 'recoil'],
    [1.2, -4.9, 'fixed'],
    [1.2, 4.9, 'fixed'],
    [6.4, -4.9, 'fixed'],
    [6.4, 4.9, 'fixed'],
  ],
};

const standardCannon: WeaponModel = {
  id: 'standard-cannon',
  name: WEAPON_CATALOG['standard-cannon'].name,
  nameEn: 'STANDARD GUN 75MM',
  caliberMm: WEAPON_CATALOG['standard-cannon'].caliberMm,
  feature: '修长身管 · 陶瓷热护套 · 大型精密防盾 · 低阻双室制退器',
  size: { length: 91.25, width: 30.4 },
  seatRingDiameter: 32,
  muzzle: [65, 0],
  boreDiameter: 3.4,
  recoilTravel: 4.2,
  mantlet: { fromX: -6, toX: 14, halfHeight: 11, radius: 4, tone: 'ceramic' },
  barrels: [
    { fromX: -5, toX: 62, halfWidthStart: 4.5, halfWidthEnd: 2.9, tone: 'ceramicShade' },
  ],
  boxes: [
    box(-14, 0, 21, 14.5, 3, 'mechanical', 'recoil'),
    box(-14, 0, 15, 8.4, 2, 'ceramicShade', 'recoil'),
    box(-24.5, 0, 3.5, 11, 1.4, 'mechanicalHi', 'recoil'),
  ],
  channels: [
    // 身管复进机外筒（固定导筒）
    { fromX: -16, toX: -3, y: -13.2, halfWidth: 2.0, tone: 'mechanical', group: 'fixed' },
    { fromX: -16, toX: -3, y: 13.2, halfWidth: 2.0, tone: 'mechanical', group: 'fixed' },
    // 炮尾上方精钢复进机杆（随后坐滑动）
    { fromX: -19, toX: -4, y: -4.8, halfWidth: 1.5, tone: 'ceramic', group: 'recoil' },
    { fromX: -19, toX: -4, y: 4.8, halfWidth: 1.5, tone: 'ceramic', group: 'recoil' },
  ],
  bands: [
    { x: 17.5, halfHeight: 4.25, width: 1.6, group: 'recoil' },
    { x: 45, halfHeight: 3.35, width: 1.3, group: 'recoil' },
    { x: 58.5, halfHeight: 3.05, width: 1.4, group: 'recoil' },
  ],
  muzzleDevice: { fromX: 60, toX: 65, halfHeight: 3.9, radius: 1.5, ports: 2, style: 'baffle' },
  sights: [],
  rivets: [
    [-20.5, -5.4, 'recoil'],
    [-20.5, 5.4, 'recoil'],
    [-0.4, -7.6, 'fixed'],
    [-0.4, 7.6, 'fixed'],
    [4.8, -7.6, 'fixed'],
    [4.8, 7.6, 'fixed'],
    [8.8, -7.6, 'fixed'],
    [8.8, 7.6, 'fixed'],
  ],
};

const heavyCannon: WeaponModel = {
  id: 'heavy-cannon',
  name: WEAPON_CATALOG['heavy-cannon'].name,
  nameEn: 'HEAVY CANNON 128MM',
  caliberMm: WEAPON_CATALOG['heavy-cannon'].caliberMm,
  feature: '钝厚重防盾与叠甲边 · 粗壁短身管加固箍 · 大口径双室冲击制退器',
  size: { length: 87, width: 34.2 },
  seatRingDiameter: 38,
  muzzle: [58, 0],
  boreDiameter: 6.4,
  recoilTravel: 5.0,
  mantlet: { fromX: -6, toX: 13, halfHeight: 13, radius: 4.5, tone: 'ceramic', heavyRim: true },
  barrels: [
    { fromX: -6, toX: 47, halfWidthStart: 7.2, halfWidthEnd: 5.8, tone: 'ceramicShade' },
  ],
  boxes: [
    // 固定侧耳轴座
    box(-5, -14.6, 11, 5, 1.5, 'mechanical', 'fixed'),
    box(-5, 14.6, 11, 5, 1.5, 'mechanical', 'fixed'),
    // 重型炮尾与立楔式闩体块
    box(-16, 0, 23, 19, 3.5, 'mechanical', 'recoil'),
    box(-17, 0, 11, 12, 2, 'ceramicShade', 'recoil'),
    box(-27, 0, 4, 14, 1.5, 'mechanicalHi', 'recoil'),
  ],
  channels: [
    { fromX: -23, toX: -7, y: -7.6, halfWidth: 1.7, tone: 'mechanicalHi', group: 'recoil' },
    { fromX: -23, toX: -7, y: 7.6, halfWidth: 1.7, tone: 'mechanicalHi', group: 'recoil' },
  ],
  bands: [
    { x: 17.5, halfHeight: 7.25, width: 2.8, group: 'recoil' },
    { x: 29.5, halfHeight: 6.85, width: 2.6, group: 'recoil' },
    { x: 40.5, halfHeight: 6.3, width: 2.4, group: 'recoil' },
  ],
  muzzleDevice: { fromX: 45, toX: 58, halfHeight: 8.2, radius: 2.4, ports: 2, style: 'heavy' },
  sights: [],
  rivets: [
    [0, -10, 'fixed'],
    [0, 10, 'fixed'],
    [4.2, -10, 'fixed'],
    [4.2, 10, 'fixed'],
    [8.2, -10, 'fixed'],
    [8.2, 10, 'fixed'],
    [-22, -4.2, 'recoil'],
    [-22, 4.2, 'recoil'],
  ],
};

export const WEAPON_MODEL_ORDER: readonly WeaponKind[] = WEAPON_ORDER;

export const WEAPON_MODELS: Readonly<Record<WeaponKind, WeaponModel>> = {
  'machine-gun': machineGun,
  'light-cannon': lightCannon,
  'standard-cannon': standardCannon,
  'heavy-cannon': heavyCannon,
};

export function getWeaponModel(id: WeaponKind): WeaponModel {
  return WEAPON_MODELS[id];
}

/** 计算指定后坐量下的炮口局部坐标（局部原点为座圈枢轴，recoil ∈ [0, 1]） */
export function weaponMuzzlePoint(
  model: WeaponModel,
  recoil = 0,
): { x: number; y: number } {
  const r = Math.min(1, Math.max(0, recoil));
  return { x: model.muzzle[0] - r * model.recoilTravel, y: model.muzzle[1] };
}

/** 局部坐标（相对座圈枢轴）→ 指定尺寸贴图上的像素坐标（含画布中心平移） */
export function localToWeaponTexture(
  point: WeaponVec2,
  pixelSize: number = WEAPON_TEXTURE_SIZE,
): { x: number; y: number } {
  const unit = pixelSize / WEAPON_MASTER_SIZE;
  return {
    x: (WEAPON_ANCHOR[0] + point[0]) * unit,
    y: (WEAPON_ANCHOR[1] + point[1]) * unit,
  };
}
