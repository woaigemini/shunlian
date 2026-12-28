/**
 * 车库数据模型（主菜单 · 战斗共用）
 *
 * 【定位】
 * - 与 menu.html 的「坦克库 · 车库编成」使用同一份 localStorage 数据
 *   （key: tank-menu-garages-v2）；
 * - 一个车库 = 一次战斗可用的 6 台坦克：3 个轻 / 装甲位 + 2 个中型位 + 1 个重型位；
 * - 战斗入口读取当前出战车库，并把某个车位的配置转换成可直接上场的 UnitBlueprint。
 *
 * 【边界】
 * - 纯数据 + 纯逻辑，无 DOM / Canvas / Audio，可在 Node 测试中直接导入；
 * - 只读取 / 清洗车库数据，不修改 menu 的编辑行为。
 */

import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId } from '../chassis/chassisModel';
import { getChassisSlotCount, SUB_TURRET_MASS_RATIO } from '../chassis/mount';
import { MOBILITY_PROFILES } from '../chassis/mobility';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../weapons/catalog';
import type { WeaponKind } from '../weapons/types';
import type { DetectorKind } from '../turret/detector';
import { createDefaultUnitBlueprint, createSlotAssembly, normalizeUnitBlueprint } from '../unit';
import type { UnitBlueprint } from '../unit/types';

/* ───────────────────────── 车位定义 ───────────────────────── */

export type GarageSlotClass = 'light' | 'medium' | 'heavy';

export interface GarageSlotSpec {
  id: string;
  klass: GarageSlotClass;
  /** 车位显示名（如「轻 / 装甲位 1」） */
  label: string;
  klassLabel: string;
}

/**
 * 一个车库 = 一次战斗上场的 6 台坦克：
 * 3 个轻 / 装甲位（装甲车与轻型坦克共用）、2 个中型位、1 个重型位。
 */
export const GARAGE_SLOTS: readonly GarageSlotSpec[] = [
  { id: 'light-1', klass: 'light', label: '轻 / 装甲位 1', klassLabel: '轻 / 装甲' },
  { id: 'light-2', klass: 'light', label: '轻 / 装甲位 2', klassLabel: '轻 / 装甲' },
  { id: 'light-3', klass: 'light', label: '轻 / 装甲位 3', klassLabel: '轻 / 装甲' },
  { id: 'medium-1', klass: 'medium', label: '中型位 1', klassLabel: '中型' },
  { id: 'medium-2', klass: 'medium', label: '中型位 2', klassLabel: '中型' },
  { id: 'heavy-1', klass: 'heavy', label: '重型位 1', klassLabel: '重型' },
];

export const SLOT_CLASS_ACCENT: Readonly<Record<GarageSlotClass, string>> = {
  light: '#a3e635',
  medium: '#60a5fa',
  heavy: '#f97316',
};

/* ───────────────────────── 车库数据 ───────────────────────── */

export interface GarageSlotConfig {
  chassis: ChassisId;
  weapon: WeaponKind;
  /** 副武器（仅中 / 重型坦克第 2 炮位有效；null = 空置） */
  secondaryWeapon: WeaponKind | null;
  detector: DetectorKind;
}

export interface GaragePreset {
  id: string;
  name: string;
  slots: Record<string, GarageSlotConfig>;
  updatedAt: number;
}

export interface StoredGarages {
  activeId: string;
  presets: GaragePreset[];
}

/** 与 menu.html 坦克库共用的 localStorage 键（版本化，避免旧数据串味） */
export const GARAGE_STORAGE_KEY = 'tank-menu-garages-v2';
export const MAX_GARAGE_NAME = 16;
export const MAX_GARAGE_PRESETS = 12;
export const DEFAULT_GARAGE_NAME = '初始编队';
export const DEFAULT_SLOT_ID = 'medium-1';
/** 坦克库「上次编辑车位」的长期记忆键（首次进入则随机一个车位） */
export const GARAGE_SELECTED_SLOT_STORAGE_KEY = 'tank-menu-selected-slot-v1';

/** 仅依赖 localStorage / sessionStorage 的最小接口，方便 Node 测试注入假存储 */
export interface GarageStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultGarageStorage(): GarageStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * 坦克库首次进入时的默认选中车位：
 * - 有长期记忆则恢复上次选中的车位；
 * - 没有记忆则随机选择一个车位，并立即写入记忆。
 * 说明：这是 UI 的选中记忆，不影响战斗中车库的 6 台出场顺序。
 */
export function pickInitialGarageSlotId(storage: GarageStorage | null = defaultGarageStorage()): string {
  if (storage) {
    try {
      const saved = storage.getItem(GARAGE_SELECTED_SLOT_STORAGE_KEY);
      if (saved && GARAGE_SLOTS.some((slot) => slot.id === saved)) return saved;
    } catch {
      // 忽略读取失败，继续走首次随机
    }
  }

  const index = Math.floor(Math.random() * GARAGE_SLOTS.length);
  const slot = GARAGE_SLOTS[Math.min(Math.max(index, 0), GARAGE_SLOTS.length - 1)] ?? GARAGE_SLOTS[3];
  try {
    storage?.setItem(GARAGE_SELECTED_SLOT_STORAGE_KEY, slot.id);
  } catch {
    // 存储不可用时只保留本次随机结果
  }
  return slot.id;
}

/** 记录玩家最后一次编辑 / 选中的车位，供下次进入坦克库恢复 */
export function rememberGarageSlotId(slotId: string, storage: GarageStorage | null = defaultGarageStorage()): void {
  if (!GARAGE_SLOTS.some((slot) => slot.id === slotId)) return;
  try {
    storage?.setItem(GARAGE_SELECTED_SLOT_STORAGE_KEY, slotId);
  } catch {
    // 忽略存储错误
  }
}

/* ───────────────────────── 车位工具函数 ───────────────────────── */

export function slotOf(id: string): GarageSlotSpec {
  return GARAGE_SLOTS.find((slot) => slot.id === id) ?? GARAGE_SLOTS[3];
}

export function chassisSlotClass(id: ChassisId): GarageSlotClass {
  if (id === 'heavy-tank') return 'heavy';
  if (id === 'medium-tank') return 'medium';
  return 'light';
}

export function klassLabelOfClass(klass: GarageSlotClass): string {
  return klass === 'light' ? '轻 / 装甲' : klass === 'medium' ? '中型' : '重型';
}

export function chassisAllowedInSlot(id: ChassisId, slot: GarageSlotSpec): boolean {
  return chassisSlotClass(id) === slot.klass;
}

export function chassisOptionsForClass(klass: GarageSlotClass): ChassisId[] {
  return CHASSIS_ORDER.filter((id) => chassisSlotClass(id) === klass);
}

/** 该底盘是否有副炮位（中 / 重型坦克的第 2 炮位；装甲车 / 轻坦只有 1 个炮位） */
export function hasSecondarySlot(chassis: ChassisId): boolean {
  return getChassisSlotCount(chassis) >= 2;
}

/**
 * 副炮位小座圈能否安装该武器：
 * 与桥接层同一质量口径（炮塔座 1t + 武器质量 ≤ 主接口上限 × 0.5）。
 * 返回 false 只代表物理装不下，不代表规则禁用。
 */
export function secondaryWeaponAllowed(chassis: ChassisId, weapon: WeaponKind | null): boolean {
  if (weapon === null) return true;
  if (!hasSecondarySlot(chassis)) return false;
  const mass = 1 + WEAPON_CATALOG[weapon].mass;
  const maxMass = MOBILITY_PROFILES[chassis].maxTurretMass * SUB_TURRET_MASS_RATIO;
  return mass <= maxMass + 1e-9;
}

/* ───────────────────────── 默认车库 ───────────────────────── */

/** 默认 6 台编成：轻 / 装甲 3（装甲车 + 轻型坦克 ×2）· 中型 2 · 重型 1 */
export function defaultSlotConfig(slotId: string): GarageSlotConfig {
  switch (slotId) {
    case 'light-1':
      return { chassis: 'armored-car', weapon: 'machine-gun', secondaryWeapon: null, detector: 'infrared' };
    case 'light-2':
      return { chassis: 'light-tank', weapon: 'light-cannon', secondaryWeapon: null, detector: 'radar' };
    case 'light-3':
      return { chassis: 'light-tank', weapon: 'machine-gun', secondaryWeapon: null, detector: 'infrared' };
    case 'medium-1':
      return { chassis: 'medium-tank', weapon: 'standard-cannon', secondaryWeapon: 'machine-gun', detector: 'radar' };
    case 'medium-2':
      return { chassis: 'medium-tank', weapon: 'light-cannon', secondaryWeapon: 'machine-gun', detector: 'infrared' };
    case 'heavy-1':
      return { chassis: 'heavy-tank', weapon: 'heavy-cannon', secondaryWeapon: 'light-cannon', detector: 'radar' };
    default:
      return { chassis: 'medium-tank', weapon: 'standard-cannon', secondaryWeapon: 'machine-gun', detector: 'radar' };
  }
}

export function defaultSlotConfigs(): Record<string, GarageSlotConfig> {
  const slots: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) slots[slot.id] = defaultSlotConfig(slot.id);
  return slots;
}

export function cloneSlots(slots: Record<string, GarageSlotConfig>): Record<string, GarageSlotConfig> {
  const out: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) out[slot.id] = { ...slots[slot.id] };
  return out;
}

export function makeGarageId(): string {
  return `garage-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function makeDefaultPreset(): GaragePreset {
  return { id: makeGarageId(), name: DEFAULT_GARAGE_NAME, slots: defaultSlotConfigs(), updatedAt: Date.now() };
}

/* ───────────────────────── 清洗与读取 ───────────────────────── */

export function sanitizeSlotConfig(raw: unknown, slotId: string): GarageSlotConfig {
  const fallback = defaultSlotConfig(slotId);
  if (!raw || typeof raw !== 'object') return fallback;
  const rec = raw as Record<string, unknown>;
  const slot = slotOf(slotId);
  const chassis = typeof rec.chassis === 'string' ? (rec.chassis as ChassisId) : null;
  const weapon = typeof rec.weapon === 'string' ? (rec.weapon as WeaponKind) : null;
  const secondaryRaw = typeof rec.secondaryWeapon === 'string' ? (rec.secondaryWeapon as WeaponKind) : null;
  const detector = rec.detector === 'infrared' || rec.detector === 'radar' ? rec.detector : null;
  const safeChassis =
    chassis && chassis in CHASSIS_MODELS && chassisAllowedInSlot(chassis, slot) ? chassis : fallback.chassis;
  const safeSecondary =
    secondaryRaw && WEAPON_ORDER.includes(secondaryRaw) && secondaryWeaponAllowed(safeChassis, secondaryRaw)
      ? secondaryRaw
      : fallback.secondaryWeapon;
  return {
    chassis: safeChassis,
    weapon: weapon && WEAPON_ORDER.includes(weapon) ? weapon : fallback.weapon,
    secondaryWeapon: secondaryWeaponAllowed(safeChassis, safeSecondary) ? safeSecondary : null,
    detector: detector ?? fallback.detector,
  };
}

export function sanitizePreset(raw: unknown): GaragePreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id) return null;
  const name =
    typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, MAX_GARAGE_NAME) : '未命名编队';
  const rawSlots = rec.slots && typeof rec.slots === 'object' ? (rec.slots as Record<string, unknown>) : {};
  const slots: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) slots[slot.id] = sanitizeSlotConfig(rawSlots[slot.id], slot.id);
  const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now();
  return { id: rec.id, name, slots, updatedAt };
}

/**
 * 读取车库列表；无数据时生成默认车库并写回存储
 * （与 menu 坦克库首次进入行为一致）。
 */
export function loadGarages(storage: GarageStorage | null = defaultGarageStorage()): StoredGarages {
  const makeFallback = (): StoredGarages => {
    const seeded = makeDefaultPreset();
    return { activeId: seeded.id, presets: [seeded] };
  };

  if (!storage) return makeFallback();

  let raw: string | null = null;
  try {
    raw = storage.getItem(GARAGE_STORAGE_KEY);
  } catch {
    return makeFallback();
  }

  if (raw === null) {
    const initial = makeFallback();
    try {
      storage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(initial));
    } catch {
      // 存储不可用时仅保留内存状态
    }
    return initial;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    const rec = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    const list: unknown[] = Array.isArray(rec.presets) ? rec.presets : [];
    const presets: GaragePreset[] = [];
    for (const item of list) {
      const preset = sanitizePreset(item);
      if (!preset || presets.some((p) => p.id === preset.id)) continue;
      presets.push(preset);
      if (presets.length >= MAX_GARAGE_PRESETS) break;
    }
    if (presets.length === 0) presets.push(makeDefaultPreset());
    const activeId =
      typeof rec.activeId === 'string' && presets.some((p) => p.id === rec.activeId) ? rec.activeId : presets[0].id;
    return { activeId, presets };
  } catch {
    return makeFallback();
  }
}

/** 读取当前出战车库 */
export function activeGarageOf(stored: StoredGarages): GaragePreset {
  return stored.presets.find((preset) => preset.id === stored.activeId) ?? stored.presets[0];
}

/** 直接读取当前出战车库（战斗入口使用） */
export function loadActiveGarage(storage: GarageStorage | null = defaultGarageStorage()): GaragePreset {
  return activeGarageOf(loadGarages(storage));
}

/** 车库摘要（如「中型坦克×2 · 轻型坦克×2 · 装甲车 · 重型坦克」） */
export function garageSummaryText(garage: GaragePreset): string {
  const counts = new Map<string, number>();
  for (const slot of GARAGE_SLOTS) {
    const name = CHASSIS_MODELS[garage.slots[slot.id].chassis].name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name}×${n}` : name)).join(' · ');
}

/** 车库编成统计：3 轻 / 装甲 + 2 中 + 1 重 */
export interface GarageComposition {
  light: number;
  medium: number;
  heavy: number;
}

export function compositionOfBlueprints(lineup: readonly UnitBlueprint[]): GarageComposition {
  const composition: GarageComposition = { light: 0, medium: 0, heavy: 0 };
  for (const blueprint of lineup) composition[chassisSlotClass(blueprint.profile)] += 1;
  return composition;
}

export function garageCompositionText(garage: GaragePreset): string {
  const composition = compositionOfBlueprints(garageLineup(garage));
  return `${composition.light}轻/装甲 · ${composition.medium}中 · ${composition.heavy}重`;
}

/** 车库 → 6 台按出场顺序排列的完整蓝图（0–2 轻/装甲，3–4 中坦，5 重坦） */
export function garageLineup(garage: GaragePreset): UnitBlueprint[] {
  return GARAGE_SLOTS.map((slot) => garageSlotToBlueprint(garage, slot.id));
}

/**
 * 选择首台出战坦克后重排车库队列：
 * 选中的坦克排第 1，其余 5 台按原车库顺序跟随，保证整个车库仍会轮完。
 */
export function reorderLineupForStart(lineup: readonly UnitBlueprint[], startIndex: number): UnitBlueprint[] {
  const length = lineup.length;
  if (length === 0) return [];
  const index = Math.min(length - 1, Math.max(0, Math.floor(Number.isFinite(startIndex) ? startIndex : 0)));
  return [lineup[index]!, ...lineup.slice(0, index), ...lineup.slice(index + 1)];
}

/* ───────────────────────── 车位 → 战斗蓝图 ───────────────────────── */

/** 车位配置转换成可直接交给 GameApp 的完整坦克蓝图 */
export function garageSlotToBlueprint(garage: GaragePreset, slotId: string): UnitBlueprint {
  const slot = slotOf(slotId);
  const config = garage.slots[slot.id] ?? defaultSlotConfig(slot.id);
  const blueprint = createDefaultUnitBlueprint(
    config.chassis,
    `${CHASSIS_MODELS[config.chassis].name} · ${WEAPON_CATALOG[config.weapon].name}`,
  );
  blueprint.id = `garage-${garage.id}-${slot.id}`;
  const slots = [createSlotAssembly(config.weapon)];
  if (hasSecondarySlot(config.chassis)) slots.push(createSlotAssembly(config.secondaryWeapon));
  blueprint.slots = slots;
  blueprint.detector = {
    id: config.detector === 'infrared' ? 'infrared-detector' : 'radar-detector',
    kind: config.detector,
  };
  return normalizeUnitBlueprint(blueprint);
}

/** 菜单 URL 配装查询：找出最匹配的车位（用于选择界面默认高亮） */
export interface GarageSlotQuery {
  chassis?: string | null;
  weapon?: string | null;
  secondaryWeapon?: string | null;
  detector?: string | null;
}

export function findMatchingSlotId(garage: GaragePreset, query: GarageSlotQuery): string | null {
  const chassis = query.chassis && query.chassis in CHASSIS_MODELS ? (query.chassis as ChassisId) : null;
  const weapon =
    query.weapon && (WEAPON_ORDER as readonly string[]).includes(query.weapon) ? (query.weapon as WeaponKind) : null;
  const secondaryGiven = query.secondaryWeapon !== undefined;
  const secondaryWeapon =
    secondaryGiven && query.secondaryWeapon && (WEAPON_ORDER as readonly string[]).includes(query.secondaryWeapon)
      ? (query.secondaryWeapon as WeaponKind)
      : null;
  const detector = query.detector === 'infrared' || query.detector === 'radar' ? query.detector : null;

  if (!chassis && !weapon && !secondaryGiven && !detector) return DEFAULT_SLOT_ID;

  let best: { id: string; score: number } | null = null;
  for (const slot of GARAGE_SLOTS) {
    const config = garage.slots[slot.id];
    if (!config) continue;
    let score = 0;
    if (chassis) {
      if (config.chassis !== chassis) continue;
      score += 4;
    }
    if (weapon) {
      if (config.weapon !== weapon) continue;
      score += 2;
    }
    if (secondaryGiven) {
      if (config.secondaryWeapon !== secondaryWeapon) continue;
      score += 1;
    }
    if (detector) {
      if (config.detector !== detector) continue;
      score += 1;
    }
    if (!best || score > best.score) best = { id: slot.id, score };
  }
  return best?.id ?? null;
}