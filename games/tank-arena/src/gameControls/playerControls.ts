/**
 * 玩家操作方案（重写版，独立于调试台）。
 *
 * 设计目标：
 * - 玩家键位只从本模块的新存储键读取，绝不读取 / 混用 `tank.controlDebug.settings.v1`；
 * - 默认始终是 WSAD 移动，任何旧方向键移动方案都视为无效数据；
 * - 菜单设置页和战斗页共用同一份 profile，保证显示与实际操作一致。
 */
import {
  createDefaultKeyBindings,
  normalizeKeyBindings,
  type HullControlMode,
  type KeyBindings,
  type MouseFireButton,
  type TurretControlMode,
} from '../controlDebug/bindings';

export type MobileAdaptationMode = 'auto' | 'touch' | 'desktop';

/** 战斗灵敏度：全部为倍率（1 = 默认），摇杆死区为 0–30% 的实际比例 */
export interface ControlSensitivity {
  /** 镜头跟随车头转向的速度倍率 */
  cameraFollow: number;
  /** 触屏炮塔转向按键的目标角速度倍率 */
  turretTurn: number;
  /** 摇杆前后 / 左右移动输出倍率 */
  joystickMove: number;
  /** 摇杆转向输出倍率 */
  joystickTurn: number;
  /** 摇杆死区（0–0.3） */
  joystickDeadzone: number;
  /** 滚轮 / 按钮缩放速度倍率 */
  zoomSpeed: number;
}

/** 默认灵敏度：保持此前手感不变 */
export const DEFAULT_CONTROL_SENSITIVITY: Readonly<ControlSensitivity> = {
  cameraFollow: 1,
  turretTurn: 1,
  joystickMove: 1,
  joystickTurn: 1,
  joystickDeadzone: 0.12,
  zoomSpeed: 1,
};

export interface PlayerControlProfile {
  version: 1;
  hullMode: HullControlMode;
  turretMode: TurretControlMode;
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
  /** 主界面设置：AI 自动瞄准辅助 */
  autoAim: boolean;
  /** 主界面设置：移动端触屏适配策略 */
  mobileMode: MobileAdaptationMode;
  /** 主界面 / 战斗内设置：各项灵敏度 */
  sensitivity: ControlSensitivity;
}

function normalizeScale(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(2, Math.max(0.3, Math.round(value * 100) / 100));
}

function normalizeSensitivity(raw: unknown): ControlSensitivity {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const deadzone =
    typeof value.joystickDeadzone === 'number' && Number.isFinite(value.joystickDeadzone)
      ? Math.min(0.3, Math.max(0, Math.round(value.joystickDeadzone * 100) / 100))
      : DEFAULT_CONTROL_SENSITIVITY.joystickDeadzone;
  return {
    cameraFollow: normalizeScale(value.cameraFollow, DEFAULT_CONTROL_SENSITIVITY.cameraFollow),
    turretTurn: normalizeScale(value.turretTurn, DEFAULT_CONTROL_SENSITIVITY.turretTurn),
    joystickMove: normalizeScale(value.joystickMove, DEFAULT_CONTROL_SENSITIVITY.joystickMove),
    joystickTurn: normalizeScale(value.joystickTurn, DEFAULT_CONTROL_SENSITIVITY.joystickTurn),
    joystickDeadzone: deadzone,
    zoomSpeed: normalizeScale(value.zoomSpeed, DEFAULT_CONTROL_SENSITIVITY.zoomSpeed),
  };
}

/** 玩家操作独立存档键：与调试台 / 旧版本完全隔离 */
export const PLAYER_CONTROLS_STORAGE_KEY = 'tank.playerControls.v1';

export function createDefaultPlayerControls(): PlayerControlProfile {
  return {
    version: 1,
    hullMode: 'wasd',
    turretMode: 'mouse',
    bindings: createDefaultKeyBindings(),
    mouseFireButton: 0,
    autoAim: false,
    mobileMode: 'auto',
    sensitivity: { ...DEFAULT_CONTROL_SENSITIVITY },
  };
}

/** 清洗任意来源的操作存档；方向键移动会被 normalizeKeyBindings 迁回 WSAD 默认 */
export function normalizePlayerControls(raw: unknown): PlayerControlProfile {
  const defaults = createDefaultPlayerControls();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const r = raw as Record<string, unknown>;
  return {
    version: 1,
    hullMode: r.hullMode === 'wasd' || r.hullMode === 'tracks' ? r.hullMode : defaults.hullMode,
    turretMode: r.turretMode === 'mouse' || r.turretMode === 'keys' ? r.turretMode : defaults.turretMode,
    bindings: normalizeKeyBindings(r.bindings),
    mouseFireButton:
      r.mouseFireButton === 0 || r.mouseFireButton === 1 || r.mouseFireButton === 2
        ? r.mouseFireButton
        : defaults.mouseFireButton,
    autoAim: typeof r.autoAim === 'boolean' ? r.autoAim : defaults.autoAim,
    mobileMode:
      r.mobileMode === 'touch' || r.mobileMode === 'desktop' || r.mobileMode === 'auto'
        ? r.mobileMode
        : defaults.mobileMode,
    sensitivity: normalizeSensitivity(r.sensitivity),
  };
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** 读取玩家操作方案：只读新存档，新存档不存在时直接返回 WSAD 默认 */
export function loadPlayerControls(
  storage: Pick<Storage, 'getItem'> | null = defaultStorage(),
): PlayerControlProfile {
  try {
    const raw = storage?.getItem(PLAYER_CONTROLS_STORAGE_KEY);
    if (raw) return normalizePlayerControls(JSON.parse(raw));
  } catch {
    // 存档损坏 / 本地存储不可用时使用默认方案
  }
  return createDefaultPlayerControls();
}

/** 保存玩家操作方案（写入前再次清洗，避免方向键旧数据回写） */
export function savePlayerControls(
  profile: PlayerControlProfile,
  storage: Pick<Storage, 'setItem'> | null = defaultStorage(),
): void {
  try {
    storage?.setItem(PLAYER_CONTROLS_STORAGE_KEY, JSON.stringify(normalizePlayerControls(profile)));
  } catch {
    // 本地存储不可用时本次会话仍生效
  }
}