/**
 * 完整单位组装核心（把玩家的底盘选择 + 炮塔/武器选择 + 转盘探测器选择合成完整单位）
 *
 * 依赖方向：src/unit/ → 调用 bridge、chassis 纯公式、turret 类型、weapons 纯数据与公式。
 * 不修改上述任何下层模块，下层模块也完全不知道 src/unit/ 的存在。
 *
 * 【玩家自由原则】
 * - 任何底盘都可以配任何武器：装甲车能挂重炮（若不怕超重与推不动），轻坦能配标准炮，中坦双炮位可自由组合；
 * - 炮台转盘可再选装 1 具探测器（红外 / 雷达二选一，UnitBlueprint.detector），不占炮塔位：
 *   与炮塔同口径走桥接 connectChassisDetector 耦合（座圈校验、质量压整车、惯量并入转盘、功耗按占比扣减）；
 * - 组合是否合规只通过 compatible / issues 明确告知，从不替玩家偷偷删除或篡改选择；
 * - 组装后的所有质量压重、转速与加速度全部交给 bridge 计算，本层不重复发明底盘/炮塔/探测器公式。
 */

import { CORE_POWER_PEAKS } from '../chassis/corePower';
import { armorDefense, armorDefensePerTon, ARMOR_PROFILES } from '../chassis/armor';
import type { ChassisProfileId } from '../chassis/mobility';
import { getChassisSlotCount } from '../chassis/mount';
import type { TurretSpecifics } from '../turret/spec';
import { resolveTurretSpec, DEFAULT_TURRET_FIRE_CONTROL } from '../turret/spec';
import {
  isDetectorKind,
  resolveDetectorSpec,
  type DetectorSpecifics,
} from '../turret/detectorSpec';
import {
  turretFireCycleDuration,
  turretSustainedShotsPerSec,
  turretBurstShotsPerSec,
  turretDispersionRadiusAt,
  spreadToAccuracyPercent,
} from '../turret/fireControl';
import { WEAPON_CATALOG } from '../weapons/catalog';
import { applySecondaryWeaponRules } from '../weapons/secondary';
import {
  weaponBurstDps,
  weaponCycleDuration,
  weaponSustainedDps,
  evaluateHit,
} from '../weapons/formulas';
import type { WeaponKind, WeaponSpec } from '../weapons/types';
import { connectChassisDetector, type BridgeIssue } from '../bridge';
import type {
  AssembledPlatformTraverse,
  AssembledUnit,
  AssembledUnitSlot,
  AssembledUnitSummary,
  SlotFireControl,
  SlotFireControlMetrics,
  SlotFirepower,
  UnitBlueprint,
  UnitSlotAssembly,
} from './types';

const VALID_PROFILES: readonly ChassisProfileId[] = [
  'armored-car',
  'light-tank',
  'medium-tank',
  'heavy-tank',
];

const VALID_WEAPONS: readonly WeaponKind[] = [
  'machine-gun',
  'light-cannon',
  'standard-cannon',
  'heavy-cannon',
];

/** 各底盘参考裸自重（核心自重 + 裸车体，吨），与调试台预设保持一致；玩家可在界面上微调 */
export const DEFAULT_BASE_WEIGHT: Readonly<Record<ChassisProfileId, number>> = {
  'armored-car': 5.4,
  'light-tank': 7.5,
  'medium-tank': 10.5,
  'heavy-tank': 14,
};

/** 各底盘参考装甲厚度（mm），仅作初始草稿 */
export const DEFAULT_ARMOR_THICKNESS: Readonly<Record<ChassisProfileId, number>> = {
  'armored-car': 40,
  'light-tank': 60,
  'medium-tank': 80,
  'heavy-tank': 110,
};

/**
 * 对战规则：各底盘允许的车体装甲厚度上限（mm）。
 * 沙盒（试车场）仍可自由拖动滑条试玩，但超过该底盘上限视为不合规、不能进入对战。
 */
export const ARMOR_THICKNESS_CAPS: Readonly<Record<ChassisProfileId, number>> = {
  'armored-car': 80,
  'light-tank': 100,
  'medium-tank': 130,
  'heavy-tank': 160,
};

/** 对战规则：车体装甲倾角上限（度）；超过上限只可在试车场试驾，不能进入对战 */
export const BATTLE_ARMOR_SLOPE_MAX_DEG = 25;


/** 各底盘默认核心规格取对应共振峰位置 */
export function defaultCoreSpecFor(profile: ChassisProfileId): number {
  const index = VALID_PROFILES.indexOf(profile);
  return CORE_POWER_PEAKS[Math.max(0, index)].x;
}

function nonNeg(v: number): number {
  return Math.max(0, v);
}

/**
 * 该槽位是否覆盖了武器基准火力控制（仅试车场允许）：
 * 试车场微调需要精确验证四个参数，强制保留玩家覆盖值；
 * 对战入口 validateBlueprintRules 会拒绝这类覆盖，因此不影响实战平衡。
 */
function isSlotFireControlOverridden(slot: UnitSlotAssembly): boolean {
  if (!slot.weaponId) return false;
  const base = defaultSlotFireControl(slot.weaponId);
  const fc = resolveSlotFireControl(slot);
  return (
    Math.abs(fc.fireInterval - base.fireInterval) > 1e-6 ||
    Math.abs(fc.reloadTime - base.reloadTime) > 1e-6 ||
    Math.round(fc.magazineSize) !== Math.round(base.magazineSize) ||
    Math.abs(fc.spreadDeg - base.spreadDeg) > 1e-6
  );
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** 某武器类型的火力控制基准值（射速间隔、换弹、弹匣容量、散布）；null 取炮台通用默认 */
export function defaultSlotFireControl(weaponId: WeaponKind | null): SlotFireControl {
  const w = weaponId !== null ? WEAPON_CATALOG[weaponId] : null;
  if (!w) {
    return { ...DEFAULT_TURRET_FIRE_CONTROL };
  }
  return {
    fireInterval: w.fireInterval,
    reloadTime: w.reloadTime,
    magazineSize: w.magazineSize,
    spreadDeg: w.spreadDeg,
  };
}

/** 解析槽位最终生效的火力控制四参数（玩家覆盖优先，未覆盖取所选武器默认，最后回退通用默认） */
export function resolveSlotFireControl(slot: Partial<UnitSlotAssembly>): SlotFireControl {
  const def = defaultSlotFireControl(slot.weaponId ?? null);
  return {
    fireInterval: isFiniteNum(slot.fireInterval)
      ? Math.min(60, Math.max(0.01, slot.fireInterval))
      : def.fireInterval,
    reloadTime: isFiniteNum(slot.reloadTime) ? Math.min(60, nonNeg(slot.reloadTime)) : def.reloadTime,
    magazineSize: isFiniteNum(slot.magazineSize)
      ? Math.min(999, Math.max(1, Math.round(slot.magazineSize)))
      : def.magazineSize,
    spreadDeg: isFiniteNum(slot.spreadDeg) ? Math.min(30, nonNeg(slot.spreadDeg)) : def.spreadDeg,
  };
}

export function createSlotAssembly(
  weaponId: WeaponKind | null,
  overrides: Partial<UnitSlotAssembly> = {},
): UnitSlotAssembly {
  const fc = resolveSlotFireControl({ weaponId, ...overrides });
  return {
    installed: overrides.installed ?? true,
    weaponId,
    baseMass: overrides.baseMass ?? 1.0,
    extraMass: overrides.extraMass ?? 0,
    inertiaScale: overrides.inertiaScale ?? 1,
    traverseEfficiency: overrides.traverseEfficiency ?? 1,
    traverseFactor: overrides.traverseFactor ?? 1,
    mountType: overrides.mountType ?? 'universal',
    fireInterval: fc.fireInterval,
    reloadTime: fc.reloadTime,
    magazineSize: fc.magazineSize,
    spreadDeg: fc.spreadDeg,
    ...(overrides.label !== undefined ? { label: overrides.label } : {}),
  };
}

/** 把玩家一个槽位的选择折算为桥接层所需的炮塔特异性数据（未安装返回 null） */
export function slotToTurretSpecifics(
  slot: UnitSlotAssembly,
  globalTurnSpeedScale = 1,
): TurretSpecifics | null {
  if (!slot.installed) return null;
  const weapon = slot.weaponId !== null ? WEAPON_CATALOG[slot.weaponId] : null;
  const naturalMass = nonNeg(slot.baseMass) + (weapon ? weapon.mass : 0);
  const mass = Math.max(0, naturalMass + slot.extraMass);
  const baseInertia = (weapon ? weapon.inertiaFactor : 1) * nonNeg(slot.inertiaScale);
  // 额外配重会真实增加转动惯量：每净增 1 吨配重，惯量系数增加 0.05（减重则对称降低，下限 0.2）
  const inertiaFactor = Math.max(0.2, baseInertia + slot.extraMass * 0.05);
  const fc = resolveSlotFireControl(slot);

  return {
    id: slot.weaponId ?? 'custom-turret',
    name: slot.label ?? (weapon ? `${weapon.name}炮塔` : '自定义空炮塔'),
    mass,
    inertiaFactor,
    traverseEfficiency: nonNeg(slot.traverseEfficiency),
    traverseFactor: nonNeg(slot.traverseFactor) * nonNeg(globalTurnSpeedScale),
    mountType: slot.mountType || 'universal',
    fireInterval: fc.fireInterval,
    reloadTime: fc.reloadTime,
    magazineSize: fc.magazineSize,
    spreadDeg: fc.spreadDeg,
  };
}

/**
 * 规范化炮台转盘探测器特异性（纯函数，供蓝图规范化 / JSON 解析 / 组装共用）：
 * - null / undefined → null（不装探测器）；非对象或非法 kind → null（蓝图规范化宽松处理）；
 * - 合法 kind → 交由 resolveDetectorSpec 按种类补齐默认值并清洗非法数值（质量 / 功耗 / 射程等）；
 * - 与炮塔位一致：不篡改玩家给出的合法选择，只是把缺省 / 非法字段收敛到安全值。
 */
export function normalizeDetectorSpecifics(raw: unknown): DetectorSpecifics | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isDetectorKind(r.kind)) return null;
  const common = {
    id: typeof r.id === 'string' && r.id.length > 0 ? r.id : `detector-${r.kind}`,
    kind: r.kind,
    ...(typeof r.name === 'string' && r.name.length > 0 ? { name: r.name } : {}),
    ...(isFiniteNum(r.mass) ? { mass: r.mass } : {}),
    ...(isFiniteNum(r.inertiaFactor) ? { inertiaFactor: r.inertiaFactor } : {}),
    ...(isFiniteNum(r.powerDraw) ? { powerDraw: r.powerDraw } : {}),
    ...(typeof r.mountType === 'string' && r.mountType.length > 0 ? { mountType: r.mountType } : {}),
    ...(isFiniteNum(r.maxHp) ? { maxHp: r.maxHp } : {}),
    ...(isFiniteNum(r.defense) ? { defense: r.defense } : {}),
    ...(isFiniteNum(r.hitRadius) ? { hitRadius: r.hitRadius } : {}),
    ...(isFiniteNum(r.range) ? { range: r.range } : {}),
    ...(isFiniteNum(r.contactHold) ? { contactHold: r.contactHold } : {}),
    ...(typeof r.keyBinding === 'string' && r.keyBinding.length > 0 ? { keyBinding: r.keyBinding } : {}),
    ...(isFiniteNum(r.maxActiveTime) ? { maxActiveTime: r.maxActiveTime } : {}),
    ...(isFiniteNum(r.cooldown) ? { cooldown: r.cooldown } : {}),
  };
  if (r.kind === 'infrared') {
    return resolveDetectorSpec({
      ...common,
      kind: 'infrared',
      ...(isFiniteNum(r.halfAngleDeg) ? { halfAngleDeg: r.halfAngleDeg } : {}),
      ...(isFiniteNum(r.sweepSpeed) ? { sweepSpeed: r.sweepSpeed } : {}),
    });
  }
  return resolveDetectorSpec({
    ...common,
    kind: 'radar',
    ...(isFiniteNum(r.pulseInterval) ? { pulseInterval: r.pulseInterval } : {}),
    ...(isFiniteNum(r.waveSpeed) ? { waveSpeed: r.waveSpeed } : {}),
    ...(isFiniteNum(r.rangeStep) ? { rangeStep: r.rangeStep } : {}),
    ...(isFiniteNum(r.azimuthStepDeg) ? { azimuthStepDeg: r.azimuthStepDeg } : {}),
  });
}

/** 规范化蓝图（补齐字段与空槽，但不删除玩家的超位选择 / 探测器选择） */
export function normalizeUnitBlueprint(blueprint: UnitBlueprint): UnitBlueprint {
  const profile = VALID_PROFILES.includes(blueprint.profile) ? blueprint.profile : 'medium-tank';
  const nativeCount = getChassisSlotCount(profile);
  const rawSlots = Array.isArray(blueprint.slots) ? blueprint.slots : [];
  const length = Math.max(nativeCount, rawSlots.length);
  const slots: UnitSlotAssembly[] = [];

  for (let i = 0; i < length; i += 1) {
    const s = rawSlots[i];
    if (!s) {
      slots.push(createSlotAssembly(null, { installed: false }));
      continue;
    }
    slots.push({
      installed: Boolean(s.installed),
      weaponId: s.weaponId !== null && VALID_WEAPONS.includes(s.weaponId) ? s.weaponId : null,
      baseMass: isFiniteNum(s.baseMass) ? nonNeg(s.baseMass) : 1,
      extraMass: isFiniteNum(s.extraMass) ? s.extraMass : 0,
      inertiaScale: isFiniteNum(s.inertiaScale) ? nonNeg(s.inertiaScale) : 1,
      traverseEfficiency: isFiniteNum(s.traverseEfficiency) ? nonNeg(s.traverseEfficiency) : 1,
      traverseFactor: isFiniteNum(s.traverseFactor) ? nonNeg(s.traverseFactor) : 1,
      ...resolveSlotFireControl(s),
      mountType: typeof s.mountType === 'string' && s.mountType.length > 0 ? s.mountType : 'universal',
      ...(typeof s.label === 'string' && s.label.length > 0 ? { label: s.label } : {}),
    });
  }

  return {
    version: 1,
    id: typeof blueprint.id === 'string' && blueprint.id.length > 0 ? blueprint.id : `unit-${Date.now()}`,
    name: typeof blueprint.name === 'string' && blueprint.name.trim().length > 0 ? blueprint.name : '未命名单位',
    profile,
    coreSpec: isFiniteNum(blueprint.coreSpec) ? Math.min(1, Math.max(0, blueprint.coreSpec)) : defaultCoreSpecFor(profile),
    baseWeight: isFiniteNum(blueprint.baseWeight) ? nonNeg(blueprint.baseWeight) : DEFAULT_BASE_WEIGHT[profile],
    armorThickness: isFiniteNum(blueprint.armorThickness) ? nonNeg(blueprint.armorThickness) : 0,
    armorSlopeDeg: isFiniteNum(blueprint.armorSlopeDeg) ? Math.min(60, Math.max(0, blueprint.armorSlopeDeg)) : 0,
    ...(isFiniteNum(blueprint.areaScale) ? { areaScale: nonNeg(blueprint.areaScale) } : {}),
    mountType: typeof blueprint.mountType === 'string' && blueprint.mountType.length > 0 ? blueprint.mountType : 'universal',
    turretPowerShare: isFiniteNum(blueprint.turretPowerShare) ? nonNeg(blueprint.turretPowerShare) : 1,
    turretSpeedScale: isFiniteNum(blueprint.turretSpeedScale) ? nonNeg(blueprint.turretSpeedScale) : 1,
    detector: normalizeDetectorSpecifics(blueprint.detector),
    slots,
  };
}

/** 严格解析外部 JSON 输入为合法蓝图（格式不对时抛出明确中文错误，绝不静默吞错） */
export function parseUnitBlueprint(raw: unknown): UnitBlueprint {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('单位蓝图必须是 JSON 对象');
  }
  const r = raw as Record<string, unknown>;
  if (typeof r.profile !== 'string' || !VALID_PROFILES.includes(r.profile as ChassisProfileId)) {
    throw new Error(`无效底盘型号 profile：${String(r.profile)}`);
  }
  if (!Array.isArray(r.slots)) {
    throw new Error('缺少 slots 炮塔位数组');
  }
  for (let i = 0; i < r.slots.length; i += 1) {
    const s = r.slots[i];
    if (!s || typeof s !== 'object') throw new Error(`slots[${i}] 不是有效对象`);
    const sr = s as Record<string, unknown>;
    if (sr.weaponId !== null && (typeof sr.weaponId !== 'string' || !VALID_WEAPONS.includes(sr.weaponId as WeaponKind))) {
      throw new Error(`slots[${i}].weaponId 必须是四种武器之一或 null`);
    }
  }
  let detector: DetectorSpecifics | null = null;
  if (r.detector !== undefined && r.detector !== null) {
    if (typeof r.detector !== 'object' || Array.isArray(r.detector)) {
      throw new Error('detector 必须是探测器对象或 null');
    }
    const dr = r.detector as Record<string, unknown>;
    if (!isDetectorKind(dr.kind)) {
      throw new Error(`detector.kind 必须是 'infrared' 或 'radar'：${String(dr.kind)}`);
    }
    detector = normalizeDetectorSpecifics(dr);
  }

  const bp: UnitBlueprint = {
    version: 1,
    id: typeof r.id === 'string' && r.id.length > 0 ? r.id : `imported-${Date.now()}`,
    name: typeof r.name === 'string' ? r.name : '导入单位',
    profile: r.profile as ChassisProfileId,
    coreSpec: isFiniteNum(r.coreSpec) ? r.coreSpec : defaultCoreSpecFor(r.profile as ChassisProfileId),
    baseWeight: isFiniteNum(r.baseWeight) ? r.baseWeight : DEFAULT_BASE_WEIGHT[r.profile as ChassisProfileId],
    armorThickness: isFiniteNum(r.armorThickness) ? r.armorThickness : 0,
    armorSlopeDeg: isFiniteNum(r.armorSlopeDeg) ? r.armorSlopeDeg : 0,
    ...(isFiniteNum(r.areaScale) ? { areaScale: r.areaScale } : {}),
    mountType: typeof r.mountType === 'string' ? r.mountType : 'universal',
    turretPowerShare: isFiniteNum(r.turretPowerShare) ? r.turretPowerShare : 1,
    turretSpeedScale: isFiniteNum(r.turretSpeedScale) ? nonNeg(r.turretSpeedScale) : 1,
    detector,
    slots: r.slots.map((item) => {
      const s = item as Partial<UnitSlotAssembly>;
      return createSlotAssembly(s.weaponId ?? null, {
        installed: s.installed ?? true,
        baseMass: isFiniteNum(s.baseMass) ? s.baseMass : 1,
        extraMass: isFiniteNum(s.extraMass) ? s.extraMass : 0,
        inertiaScale: isFiniteNum(s.inertiaScale) ? s.inertiaScale : 1,
        traverseEfficiency: isFiniteNum(s.traverseEfficiency) ? s.traverseEfficiency : 1,
        traverseFactor: isFiniteNum(s.traverseFactor) ? s.traverseFactor : 1,
        ...(isFiniteNum(s.fireInterval) ? { fireInterval: s.fireInterval } : {}),
        ...(isFiniteNum(s.reloadTime) ? { reloadTime: s.reloadTime } : {}),
        ...(isFiniteNum(s.magazineSize) ? { magazineSize: s.magazineSize } : {}),
        ...(isFiniteNum(s.spreadDeg) ? { spreadDeg: s.spreadDeg } : {}),
        mountType: typeof s.mountType === 'string' ? s.mountType : 'universal',
        ...(typeof s.label === 'string' ? { label: s.label } : {}),
      });
    }),
  };
  return normalizeUnitBlueprint(bp);
}

/** 创建默认起始蓝图（仅作玩家起点草稿，所有参数之后都可自由改） */
export function createDefaultUnitBlueprint(
  profile: ChassisProfileId,
  name?: string,
): UnitBlueprint {
  const defaultWeapons: Record<ChassisProfileId, (WeaponKind | null)[]> = {
    'armored-car': ['machine-gun'],
    'light-tank': ['light-cannon'],
    'medium-tank': ['standard-cannon', 'machine-gun'],
    'heavy-tank': ['heavy-cannon', 'light-cannon'],
  };
  const profileNames: Record<ChassisProfileId, string> = {
    'armored-car': '装甲车',
    'light-tank': '轻型坦克',
    'medium-tank': '中型坦克',
    'heavy-tank': '重型坦克',
  };
  const weapons = defaultWeapons[profile];
  const count = getChassisSlotCount(profile);
  const slots: UnitSlotAssembly[] = [];
  for (let i = 0; i < count; i += 1) {
    slots.push(createSlotAssembly(weapons[i] ?? null));
  }
  return normalizeUnitBlueprint({
    version: 1,
    id: `draft-${profile}-${Date.now().toString(36)}`,
    name: name ?? `${profileNames[profile]}自定义单位`,
    profile,
    coreSpec: defaultCoreSpecFor(profile),
    baseWeight: DEFAULT_BASE_WEIGHT[profile],
    armorThickness: DEFAULT_ARMOR_THICKNESS[profile],
    armorSlopeDeg: 0,
    mountType: 'universal',
    turretPowerShare: 1,
    slots,
  });
}

/** 初始示例单位（首次打开机库时作为起点展示，玩家可自由修改或删除） */
export function createStarterBlueprints(): UnitBlueprint[] {
  const scout = createDefaultUnitBlueprint('armored-car', '轻装游骑兵（装甲车·机枪）');
  scout.id = 'starter-scout';

  const hunter = createDefaultUnitBlueprint('light-tank', '小车重炮（轻坦·标准炮）');
  hunter.id = 'starter-hunter';
  hunter.slots = [createSlotAssembly('standard-cannon')];

  const bastion = createDefaultUnitBlueprint('medium-tank', '双塔堡垒（中坦·重炮+机枪）');
  bastion.id = 'starter-bastion';
  bastion.slots = [createSlotAssembly('heavy-cannon'), createSlotAssembly('machine-gun')];

  return [scout, hunter, bastion];
}

/**
 * 对战合法性规则校验（在桥接机械规则之外，锁定调试台自由滑条与违规挂载）：
 * - 底盘裸自重必须等于底盘预设（沙盒滑条改过的裸重不能带入对战）；
 * - 装甲厚度不超过该底盘上限、倾角不超过 25°、不得改写面积系数；
 * - 炮塔火力控制四参数必须等于所选武器基准（不能带 0.1s 极限射速 / 999 弹匣等覆盖）；
 * - 炮塔座质量 / 额外配重 / 惯量倍率 / 方向机效率 / 方向机功率倍率 / 全局转速倍率 / 功率分配保持基准值；
 * - 副炮位不再限制武器种类：任何武器都可以安装（仅受该炮位座圈质量上限约束），装几门、装什么由玩家决定；
 *   副武器的数值削弱与主武器协同惩罚由 src/weapons/secondary.ts 统一处理，不用禁用代替平衡。
 * 违反任意一条都会产生 error 级 issue，使 compatible = false（沙盒仍可预览与试驾，但对战入口拒绝入场）。
 */
export function validateBlueprintRules(input: UnitBlueprint): BridgeIssue[] {
  const bp = normalizeUnitBlueprint(input);
  const issues: BridgeIssue[] = [];

  const presetBaseWeight = DEFAULT_BASE_WEIGHT[bp.profile];
  if (Math.abs(bp.baseWeight - presetBaseWeight) > 1e-6) {
    issues.push({
      level: 'error',
      code: 'BASE_WEIGHT_OFF_PRESET',
      message: `底盘裸自重 ${bp.baseWeight.toFixed(2)}t 偏离 ${bp.profile} 预设 ${presetBaseWeight.toFixed(2)}t（对战锁定底盘预设自重）`,
    });
  }

  const armorCap = ARMOR_THICKNESS_CAPS[bp.profile];
  if (bp.armorThickness > armorCap + 1e-6) {
    issues.push({
      level: 'error',
      code: 'ARMOR_LIMIT_EXCEEDED',
      message: `装甲厚度 ${bp.armorThickness}mm 超过该底盘上限 ${armorCap}mm`,
    });
  }
  if (bp.armorSlopeDeg > BATTLE_ARMOR_SLOPE_MAX_DEG + 1e-6) {
    issues.push({
      level: 'error',
      code: 'ARMOR_LIMIT_EXCEEDED',
      message: `装甲倾角 ${bp.armorSlopeDeg}° 超过对战上限 ${BATTLE_ARMOR_SLOPE_MAX_DEG}°（沙盒可继续试驾）`,
    });
  }
  const presetArea = ARMOR_PROFILES[bp.profile].areaScale;
  if (bp.areaScale !== undefined && Math.abs(bp.areaScale - presetArea) > 1e-6) {
    issues.push({
      level: 'error',
      code: 'ARMOR_LIMIT_EXCEEDED',
      message: `车体面积系数 ${bp.areaScale} 偏离该底盘预设 ${presetArea}`,
    });
  }

  if (Math.abs(bp.turretPowerShare - 1) > 1e-6) {
    issues.push({
      level: 'error',
      code: 'SLOT_TUNING_OVERRIDE',
      message: `核心功率分配比例 ${bp.turretPowerShare} 偏离基准 1（对战锁定为基准值）`,
    });
  }
  if (Math.abs((bp.turretSpeedScale ?? 1) - 1) > 1e-6) {
    issues.push({
      level: 'error',
      code: 'SLOT_TUNING_OVERRIDE',
      message: `炮塔转动速度总倍率 ${bp.turretSpeedScale} 偏离基准 1（对战锁定为基准值）`,
    });
  }

  for (let i = 0; i < bp.slots.length; i += 1) {
    const slot = bp.slots[i];
    if (!slot.installed) continue;
    const label = i === 0 ? '主炮位' : i === 1 ? '副炮位' : `扩展位 ${i + 1}`;
    if (
      Math.abs(slot.baseMass - 1) > 1e-6 ||
      Math.abs(slot.extraMass) > 1e-6 ||
      Math.abs(slot.inertiaScale - 1) > 1e-6 ||
      Math.abs(slot.traverseEfficiency - 1) > 1e-6 ||
      Math.abs(slot.traverseFactor - 1) > 1e-6
    ) {
      issues.push({
        level: 'error',
        code: 'SLOT_TUNING_OVERRIDE',
        slotIndex: i,
        message: `${label}：炮塔座质量 / 配重 / 惯量 / 方向机微调仅限试车场（对战锁定基准值 1t / 0t / 1× / 1× / 1×）`,
      });
    }
    if (slot.weaponId !== null) {
      const base = defaultSlotFireControl(slot.weaponId);
      const fc = resolveSlotFireControl(slot);
      if (
        Math.abs(fc.fireInterval - base.fireInterval) > 1e-6 ||
        Math.abs(fc.reloadTime - base.reloadTime) > 1e-6 ||
        Math.round(fc.magazineSize) !== Math.round(base.magazineSize) ||
        Math.abs(fc.spreadDeg - base.spreadDeg) > 1e-6
      ) {
        issues.push({
          level: 'error',
          code: 'FIRE_CONTROL_OVERRIDE',
          slotIndex: i,
          message: `${label}：射速 / 换弹 / 弹匣 / 散布覆盖仅限试车场（对战锁定所选武器基准值）`,
        });
      }

    }
  }
  return issues;
}

/** 核心组装函数：玩家蓝图 → 完整单位实例 */
export function assembleUnit(input: UnitBlueprint): AssembledUnit {
  const blueprint = normalizeUnitBlueprint(input);
  const globalSpeedScale = blueprint.turretSpeedScale ?? 1;
  const ruleIssues = validateBlueprintRules(blueprint);

  // 先按槽位展开玩家选择的武器（含试车场火力控制覆盖），再统一套用副武器机制：
  // - 副炮位武器按副武器效率削弱（射速 / 散布，单发伤害与穿深保持目录值）；
  // - 存在副武器时，主武器按副武器数量吃射速 / 散布协同惩罚。
  const weaponModifiers = applySecondaryWeaponRules(
    blueprint.slots.map((slot) => {
      if (!slot.installed || !slot.weaponId) return null;
      const base = WEAPON_CATALOG[slot.weaponId];
      const fc = resolveSlotFireControl(slot);
      return {
        ...base,
        fireInterval: fc.fireInterval,
        reloadTime: fc.reloadTime,
        magazineSize: fc.magazineSize,
        spreadDeg: fc.spreadDeg,
      };
    }),
  );
  // 试车场微调的槽位保留玩家覆盖值（对战配置不允许火力控制覆盖，实战不受此分支影响）
  for (let i = 0; i < weaponModifiers.length; i += 1) {
    const modifier = weaponModifiers[i];
    if (modifier && modifier.base && isSlotFireControlOverridden(blueprint.slots[i]!)) {
      weaponModifiers[i] = { ...modifier, effective: modifier.base };
    }
  }

  // 炮塔机械规格（质量 / 惯量 / 方向机）仍按玩家原配置走桥接；只有火力参数取修正后的武器。
  const turretSpecs: (TurretSpecifics | null)[] = blueprint.slots.map((slot, i) => {
    const effective = weaponModifiers[i]?.effective ?? null;
    return slotToTurretSpecifics(
      effective && slot.installed
        ? {
            ...slot,
            fireInterval: effective.fireInterval,
            reloadTime: effective.reloadTime,
            magazineSize: effective.magazineSize,
            spreadDeg: effective.spreadDeg,
          }
        : slot,
      globalSpeedScale,
    );
  });

  const connection = connectChassisDetector(
    {
      coreSpec: blueprint.coreSpec,
      baseWeight: blueprint.baseWeight,
      armorThickness: blueprint.armorThickness,
      profile: blueprint.profile,
      mountType: blueprint.mountType,
      ...(blueprint.areaScale !== undefined ? { areaScale: blueprint.areaScale } : {}),
    },
    turretSpecs,
    blueprint.detector ?? null,
    { turretPowerShare: blueprint.turretPowerShare },
  );

  // 过滤掉“超出原生位数但完全空置”的冗余占位槽，保留所有玩家真正安装了的超位配置供预览与提示
  const nativeSlotCount = getChassisSlotCount(blueprint.profile);
  const slots: AssembledUnitSlot[] = [];
  for (let i = 0; i < blueprint.slots.length; i += 1) {
    const choice = blueprint.slots[i];
    const bridgeSlot = connection.slots[i];
    if (!choice.installed && i >= nativeSlotCount) continue;
    if (!bridgeSlot) continue;

    const modifier = weaponModifiers[i] ?? { base: null, effective: null, role: 'empty' as const };
    const weapon = modifier.effective;
    // 火力控制指标取实际生效武器（副武器 / 主武器协同惩罚后的射速、换弹、散布），保证 UI 与实战一致
    const fc: SlotFireControl = weapon
      ? {
          fireInterval: weapon.fireInterval,
          reloadTime: weapon.reloadTime,
          magazineSize: weapon.magazineSize,
          spreadDeg: weapon.spreadDeg,
        }
      : resolveSlotFireControl(choice);
    const tSpec = bridgeSlot.turret ? resolveTurretSpec(bridgeSlot.turret.spec) : null;
    const tMass = tSpec ? tSpec.mass : 0;

    const cycleDuration = turretFireCycleDuration(fc);
    const fireControl: SlotFireControlMetrics = {
      ...fc,
      burstShotsPerSec: turretBurstShotsPerSec(fc),
      sustainedShotsPerSec: turretSustainedShotsPerSec(fc),
      cycleDuration,
      accuracyPercent: spreadToAccuracyPercent(fc.spreadDeg),
      dispersionRadiusAt10: turretDispersionRadiusAt(fc, 10),
    };

    const firepower: SlotFirepower | null = weapon
      ? {
          weapon,
          sustainedDps: weaponSustainedDps(weapon),
          burstDps: weaponBurstDps(weapon),
          cycleDuration: weaponCycleDuration(weapon),
          damagePerShot: weapon.damage,
          penetration: weapon.penetration,
          muzzleVelocity: weapon.muzzleVelocity,
          effectiveRange: weapon.effectiveRange,
          spreadDeg: weapon.spreadDeg,
          recoilImpulse: weapon.recoilImpulse,
        }
      : null;

    slots.push({
      index: i,
      label: bridgeSlot.slotLabel,
      installed: bridgeSlot.mounted,
      overflow: bridgeSlot.overflow,
      role: modifier.role,
      turretSpec: tSpec,
      turretMass: tMass,
      maxTurretMass: bridgeSlot.maxTurretMass,
      maxTurnAcceleration: bridgeSlot.turret?.maxTurnAcceleration ?? 0,
      maxTurnSpeed: bridgeSlot.turret?.maxSpeed ?? 0,
      maxTurnSpeedDeg: bridgeSlot.turret?.maxSpeedDeg ?? 0,
      firepower,
      fireControl,
      compatible: bridgeSlot.compatible && bridgeSlot.mountOk,
    });
  }

  const totalSustainedDps = slots.reduce(
    (sum, s) => sum + (s.firepower ? s.firepower.sustainedDps : 0),
    0,
  );
  const totalAlphaDamage = slots.reduce(
    (sum, s) => sum + (s.firepower ? s.firepower.damagePerShot : 0),
    0,
  );

  const summary: AssembledUnitSummary = {
    totalCombatWeight: connection.hull.totalWeight,
    hullWeight: connection.hull.hullWeight,
    armorWeight: connection.hull.armorWeight,
    totalTurretMass: connection.combined.totalTurretMass,
    detectorMass: connection.combined.detectorMass,
    detectorPowerDraw: connection.combined.detectorPowerDraw,
    corePower: connection.hull.power,
    powerToWeight: connection.combined.powerToWeight,
    maxSpeed: connection.hull.maxSpeed,
    launchAcceleration: connection.hull.launchAcceleration,
    maxTurnAcceleration: connection.hull.maxTurnAcceleration,
    maxTurnSpeed: connection.hull.maxTurnSpeed,
    maxTurnSpeedDeg: connection.hull.maxTurnSpeedDeg,
    frontDefense: armorDefense(blueprint.armorThickness, {
      slopeAngleDeg: blueprint.armorSlopeDeg,
    }),
    armorDefensePerTon: armorDefensePerTon(blueprint.armorThickness, {
      profile: blueprint.profile,
      ...(blueprint.areaScale !== undefined ? { areaScale: blueprint.areaScale } : {}),
    }),
    slotCount: nativeSlotCount,
    mountedCount: slots.filter((s) => s.installed).length,
    totalSustainedDps,
    totalAlphaDamage,
  };

  // 全部炮塔共用的转动平台：把桥上合并好的平台方向机指标暴露给运行时（所有炮塔随平台一起转）
  const platform: AssembledPlatformTraverse = {
    inertia: connection.platform.inertia,
    drivePower: connection.platform.drivePower,
    maxTurnAcceleration: connection.platform.maxTurnAcceleration,
    maxTurnSpeed: connection.platform.maxSpeed,
    maxTurnSpeedDeg: connection.platform.maxSpeedDeg,
    turnAccelerationAt: (angularSpeed: number) => connection.platformTurnAccelerationAt(angularSpeed),
  };

  return {
    blueprint,
    compatible: connection.compatible && ruleIssues.length === 0,
    mountable: connection.mountable && ruleIssues.length === 0,
    issues: ruleIssues.length > 0 ? [...connection.issues, ...ruleIssues] : connection.issues,
    summary,
    slots,
    detector: connection.detector,
    platform,
    connection,
    hullAccelerationAt: (speed: number) => connection.hullAccelerationAt(speed),
    hullTurnAccelerationAt: (angularSpeed: number) => connection.hullTurnAccelerationAt(angularSpeed),
    turretTurnAccelerationAt: (slotIndex: number, angularSpeed: number) =>
      connection.turretTurnAccelerationAt(slotIndex, angularSpeed),
    evaluateSlotFire: (slotIndex: number, targetDefense: number, distance = 0) => {
      const found = slots.find((s) => s.index === slotIndex && s.installed && s.firepower);
      if (!found || !found.firepower) return null;
      return evaluateHit(found.firepower.weapon, targetDefense, { distance });
    },
  };
}

