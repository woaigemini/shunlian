/**
 * 底盘炮塔挂载接口规则（纯底盘属性）
 *
 * 【模块边界】
 * - 属于底盘模块（src/chassis/），不引用炮塔或桥接层；
 * - 炮塔接口数量、尺寸规格、承载能力与安装位置都是底盘结构决定的固有属性。
 *
 * 【炮塔接口数量规则】
 * - 装甲车：1 个炮塔接口（单主炮大接口）
 * - 轻型坦克：1 个炮塔接口（单主炮大接口）
 * - 中型坦克：2 个炮塔接口（主炮大接口 + 副炮小接口）
 * - 重型坦克：2 个炮塔接口（主炮大接口 + 副炮小接口）
 *
 * 【双接口布局与一大一小规则】
 * - 布局：当原生炮塔接口有两个时，主副接口紧凑布置在同一块“专门的转动平台”上
 *   （两者纵向 x 相同、都在平台回转中心线上；主炮大接口在左 -Y，副炮小接口在右 +Y），
 *   由该平台统一承载并整体回转，车体因此保持修长，不再为并排双接口横向加宽。
 * - 回转：同一底盘上的全部炮塔接口都固定在平台这一块转动平台上，共用一个平台转角
 *   （getRotatedTurretSlotPlacement 给出平台绕自身中心回转后各安装座的位置），
 *   平台转多少度，全部炮塔就一起转多少度。
 * - 规格：主接口为大接口（尺寸倍率 1.0，承载上限为底盘基准上限）；
 *   副接口为小接口（尺寸倍率 0.72，默认质量上限为主接口的一半，约 0.72 倍半径尺寸）。
 *
 * 每个炮塔接口既可以装满，也可以空置（不装炮塔质量即为 0）；
 * 超出底盘原生接口数量的挂载属于违规超位，由桥接层判定为不兼容。
 */

import { MOBILITY_PROFILES, type ChassisProfileId } from './mobility';

/** 各类型底盘原生炮塔接口数量 */
export const CHASSIS_TURRET_SLOT_COUNT: Readonly<Record<ChassisProfileId, number>> = {
  'armored-car': 1,
  'light-tank': 1,
  'medium-tank': 2,
  'heavy-tank': 2,
};

/** 副炮小接口默认质量上限相对主炮大接口的比例（一大一小：主 1、副 0.5） */
export const SUB_TURRET_MASS_RATIO = 0.5;

/** 副炮小接口尺寸倍率相对主炮大接口的比例 */
export const SUB_INTERFACE_SIZE_SCALE = 0.72;

export type InterfaceSizeKind = 'large' | 'small' | 'standard';

export interface ChassisTurretSlotSpec {
  /** 炮塔位索引（0 = 主炮位，1 = 副炮位） */
  index: number;
  /** 炮塔位名称 */
  label: string;
  /** 本位允许的最大炮塔质量（吨）：双接口时主接口大、副接口小 */
  maxTurretMass: number;
  /** 接口规格档位 */
  interfaceSize: InterfaceSizeKind;
  /** 接口视觉尺寸倍率（主接口 1，副接口 0.72） */
  sizeScale: number;
}

/** 炮塔接口在车体局部坐标中的安装位置（长度单位与传入的 hullLen / hullWid 一致） */
export interface TurretSlotLocalPlacement {
  /** 局部纵向坐标（车头方向为 +X） */
  x: number;
  /** 局部横向坐标（左侧为 -Y，右侧为 +Y） */
  y: number;
  /** 接口尺寸倍率 */
  sizeScale: number;
  /** 接口规格 */
  interfaceSize: InterfaceSizeKind;
  /** 是否超出底盘原生接口数量 */
  overflow: boolean;
}

/** 专门的转动平台（承载炮塔接口、可整体绕中心回转的独立图层）在车体局部坐标中的定位 */
export interface TurretPlatformPlacement {
  /** 平台回转中心（局部坐标） */
  x: number;
  y: number;
  /** 平台回转半径（母版单位，平台所有接口座圈都落在该圆内） */
  radius: number;
}

/** 单接口底盘：转动平台位于车体中心（x = 0），半径 = 0.325·wid */
export const TURRET_PLATFORM_SINGLE_X_RATIO = 0;
export const TURRET_PLATFORM_SINGLE_RADIUS_RATIO = 0.325;
/** 双接口底盘：主副接口共用一块车体中心的转动平台（x = 0），半径 = 0.44·wid */
export const TURRET_PLATFORM_DUAL_X_RATIO = 0;
export const TURRET_PLATFORM_DUAL_RADIUS_RATIO = 0.44;
/** 双接口在平台上的横向偏移：主接口在左（-Y），副接口在右（+Y），紧贴平台中心 */
export const DUAL_MAIN_Y_RATIO = 0.185;
export const DUAL_SUB_Y_RATIO = 0.24;

/**
 * 计算专门的转动平台在车体局部坐标中的回转中心与半径（纯几何）。
 * - 单接口：平台位于车体中心并与主接口同心（x = 0，y = 0）；
 * - 双接口：主副接口共用一块车体中心的转动平台（x = 0，y = 0），半径足以同时容纳主/副接口座圈。
 */
export function getTurretPlatformPlacement(
  nativeCount: number,
  hullLen: number,
  hullWid: number,
): TurretPlatformPlacement {
  if (nativeCount <= 1) {
    return {
      x: hullLen * TURRET_PLATFORM_SINGLE_X_RATIO,
      y: 0,
      radius: hullWid * TURRET_PLATFORM_SINGLE_RADIUS_RATIO,
    };
  }
  return {
    x: hullLen * TURRET_PLATFORM_DUAL_X_RATIO,
    y: 0,
    radius: hullWid * TURRET_PLATFORM_DUAL_RADIUS_RATIO,
  };
}

/** 未指定底盘预设时默认炮塔位数量 */
export const DEFAULT_CHASSIS_SLOT_COUNT = 1;

/**
 * 查询底盘拥有的炮塔接口数量。
 * 显式传入 explicitCount 时仅在未选择四类标准预设时允许自定义（标准底盘严格按 1 / 2 规则）。
 */
export function getChassisSlotCount(profile?: ChassisProfileId, explicitCount?: number): number {
  if (profile !== undefined) return CHASSIS_TURRET_SLOT_COUNT[profile];
  if (explicitCount !== undefined) return Math.max(0, Math.floor(explicitCount));
  return DEFAULT_CHASSIS_SLOT_COUNT;
}

/**
 * 获取底盘各原生炮塔接口的默认规格（主接口大、副接口小，含各自质量上限与尺寸倍率）。
 * options.defaultMaxMass 为底盘主接口基准上限；options.slotMaxTurretMass 可按位显式覆盖。
 */
export function getChassisSlots(
  profile?: ChassisProfileId,
  options: {
    explicitCount?: number;
    defaultMaxMass?: number;
    slotMaxTurretMass?: readonly number[];
  } = {},
): ChassisTurretSlotSpec[] {
  const count = getChassisSlotCount(profile, options.explicitCount);
  const baseMax =
    options.defaultMaxMass !== undefined
      ? Math.max(0, options.defaultMaxMass)
      : profile !== undefined
        ? MOBILITY_PROFILES[profile].maxTurretMass
        : 10;

  const slots: ChassisTurretSlotSpec[] = [];
  for (let i = 0; i < count; i += 1) {
    const isMain = count === 1 || i === 0;
    const defaultMax = isMain
      ? baseMax
      : Math.round(baseMax * SUB_TURRET_MASS_RATIO * 10) / 10;
    const overrideMax = options.slotMaxTurretMass?.[i];
    slots.push({
      index: i,
      label: i === 0 ? '主炮位' : i === 1 ? '副炮位' : `扩展炮位 ${i + 1}`,
      maxTurretMass: Math.max(0, overrideMax ?? defaultMax),
      interfaceSize: isMain ? 'large' : 'small',
      sizeScale: isMain ? 1 : SUB_INTERFACE_SIZE_SCALE,
    });
  }
  return slots;
}

/**
 * 计算炮塔接口在车体局部坐标中的安装位置（纯几何，不依赖任何绘制上下文）。
 * - 单接口：位于转动平台中心（车体中心 x = 0，y = 0）；
 * - 双接口（原生 2 个）：同在一块车体中心的转动平台上，纵向 x 相同（= 平台中心 x = 0），
 *   左接口（主炮大接口）在 y = -0.185·wid，右接口（副炮小接口）在 y = +0.24·wid；
 * - 超位挂载：返回 overflow = true 并放在车体外侧供预览。
 */
export function getTurretSlotPlacement(
  slotIndex: number,
  nativeCount: number,
  hullLen: number,
  hullWid: number,
): TurretSlotLocalPlacement {
  if (slotIndex >= nativeCount) {
    const side = (slotIndex - nativeCount) % 2 === 0 ? 1 : -1;
    return {
      x: -hullLen * 0.05,
      y: side * (hullWid * 0.5 + 16),
      sizeScale: 0.85,
      interfaceSize: 'standard',
      overflow: true,
    };
  }

  const platform = getTurretPlatformPlacement(nativeCount, hullLen, hullWid);
  if (nativeCount <= 1) {
    return {
      x: platform.x,
      y: platform.y,
      sizeScale: 1,
      interfaceSize: 'large',
      overflow: false,
    };
  }

  // 双接口共用同一转动平台：纵向 x 完全相同，主在左（-Y）、副在右（+Y）紧贴平台中心
  if (slotIndex === 0) {
    return {
      x: platform.x,
      y: -hullWid * DUAL_MAIN_Y_RATIO,
      sizeScale: 1,
      interfaceSize: 'large',
      overflow: false,
    };
  }
  if (slotIndex === 1) {
    return {
      x: platform.x,
      y: hullWid * DUAL_SUB_Y_RATIO,
      sizeScale: SUB_INTERFACE_SIZE_SCALE,
      interfaceSize: 'small',
      overflow: false,
    };
  }
  // 非标准自定义底盘多于 2 个原生位时的兜底排布
  const extra = slotIndex - 1;
  return {
    x: platform.x - hullLen * 0.32 * extra,
    y: extra % 2 === 0 ? -hullWid * DUAL_MAIN_Y_RATIO : hullWid * DUAL_SUB_Y_RATIO,
    sizeScale: 0.85,
    interfaceSize: 'standard',
    overflow: false,
  };
}

/** 超出标准底盘原生炮塔位数量时的标签（仅供错误提示使用） */
export function overflowSlotLabel(index: number): string {
  return `超位炮位 ${index + 1}`;
}

/**
 * 全部炮塔共用的转动平台绕自身回转中心转过 platformRotation（相对车体，rad）后，
 * 炮塔接口在车体局部坐标中的安装位置（纯几何）。
 * - 原生炮塔接口都固定在平台上：安装座相对平台中心的偏移随 platformRotation 一起旋转
 *   （所有炮塔共用同一个平台转角，所以它们永远同步转动）；
 * - 超位（overflow）接口不在平台上，保持原位不随平台转动。
 */
export function getRotatedTurretSlotPlacement(
  slotIndex: number,
  nativeCount: number,
  hullLen: number,
  hullWid: number,
  platformRotation: number,
): TurretSlotLocalPlacement {
  const base = getTurretSlotPlacement(slotIndex, nativeCount, hullLen, hullWid);
  if (base.overflow || platformRotation === 0) return base;
  const platform = getTurretPlatformPlacement(nativeCount, hullLen, hullWid);
  const dx = base.x - platform.x;
  const dy = base.y - platform.y;
  const c = Math.cos(platformRotation);
  const s = Math.sin(platformRotation);
  return {
    ...base,
    x: platform.x + dx * c - dy * s,
    y: platform.y + dx * s + dy * c,
  };
}
