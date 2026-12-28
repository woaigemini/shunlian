/**
 * 按键操控调试页的本地参数记忆（纯逻辑，无 localStorage 直接依赖）
 */

import type { ChassisProfileId } from '../chassis/mobility';
import type { WeaponKind } from '../weapons/types';
import {
  createDefaultKeyBindings,
  isHullControlMode,
  isMouseFireButton,
  isTurretControlMode,
  normalizeKeyBindings,
  type HullControlMode,
  type KeyBindings,
  type MouseFireButton,
  type TurretControlMode,
} from './bindings';

export interface ControlDebugSettings {
  version: 1;
  hullMode: HullControlMode;
  turretMode: TurretControlMode;
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
  profile: ChassisProfileId;
  primaryWeapon: WeaponKind;
  secondaryEnabled: boolean;
  turretSpeedScale: number;
  trackGauge: number;
  targetDefense: number;
  timeScale: number;
}

/** 操控方案本地存档键：操控展示台写入，整合版读取（改键可跨页面生效） */
export const CONTROL_DEBUG_STORAGE_KEY = 'tank.controlDebug.settings.v1';

const PROFILES: readonly ChassisProfileId[] = ['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'];
const WEAPONS: readonly WeaponKind[] = ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'];
const TIME_SCALES = [0.25, 0.5, 1];

export function createDefaultControlSettings(): ControlDebugSettings {
  return {
    version: 1,
    hullMode: 'wasd',
    turretMode: 'mouse',
    bindings: createDefaultKeyBindings(),
    mouseFireButton: 0,
    profile: 'medium-tank',
    primaryWeapon: 'standard-cannon',
    secondaryEnabled: false,
    turretSpeedScale: 1,
    trackGauge: 1.5,
    targetDefense: 162,
    timeScale: 1,
  };
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

export function normalizeControlSettings(raw: unknown): ControlDebugSettings {
  const d = createDefaultControlSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const r = raw as Record<string, unknown>;
  return {
    version: 1,
    hullMode: isHullControlMode(r.hullMode) ? r.hullMode : d.hullMode,
    turretMode: isTurretControlMode(r.turretMode) ? r.turretMode : d.turretMode,
    bindings: normalizeKeyBindings(r.bindings ?? createDefaultKeyBindings(), {
      migrateLegacyArrowBindings: false,
    }),
    mouseFireButton: isMouseFireButton(r.mouseFireButton) ? r.mouseFireButton : d.mouseFireButton,
    profile: PROFILES.includes(r.profile as ChassisProfileId) ? (r.profile as ChassisProfileId) : d.profile,
    primaryWeapon: WEAPONS.includes(r.primaryWeapon as WeaponKind) ? (r.primaryWeapon as WeaponKind) : d.primaryWeapon,
    secondaryEnabled: typeof r.secondaryEnabled === 'boolean' ? r.secondaryEnabled : d.secondaryEnabled,
    turretSpeedScale: clampNum(r.turretSpeedScale, 0.1, 3, d.turretSpeedScale),
    trackGauge: clampNum(r.trackGauge, 0.8, 3.2, d.trackGauge),
    targetDefense: clampNum(r.targetDefense, 10, 500, d.targetDefense),
    timeScale: TIME_SCALES.includes(Number(r.timeScale)) ? Number(r.timeScale) : d.timeScale,
  };
}

export function serializeControlSettings(s: ControlDebugSettings): string {
  return JSON.stringify(normalizeControlSettings(s), null, 2);
}

export function parseControlSettings(json: string | null): ControlDebugSettings {
  if (!json) return createDefaultControlSettings();
  try {
    return normalizeControlSettings(JSON.parse(json) as unknown);
  } catch {
    return createDefaultControlSettings();
  }
}
