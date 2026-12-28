/**
 * 按键操控调试：控制模式、按键绑定、改键冲突处理与输入意图映射（纯逻辑，无 DOM 依赖）
 *
 * 操作方案：
 * - 底盘控制 1（wasd）：W 前进 / S 后退 / A 左转 / D 右转；
 * - 底盘控制 2（tracks）：W 左履带前 / S 左履带后 / E 右履带前 / D 右履带后（履带分开）；
 * - 炮台控制 1（mouse）：鼠标控制炮台转动，鼠标开火键（默认左键）开火；
 * - 炮台控制 2（keys）：Q 左转，右转键随底盘切换（配底盘 1 默认 E，配底盘 2 默认 A），键盘开火键（默认空格）开火；
 * - 探测器（detector）：所有操作组合下始终生效的主动技能键，默认 F（按住探测，松开或到点进入冷却），可改键；
 * - 探测视野（detectorVision）：独立的战术视野开关，默认 V（按一下打开 / 再按一下关闭），可改键。
 *
 * 约定：
 * - 所有按键使用 KeyboardEvent.code（物理键位，不受中文输入法与大小写影响）；
 * - 空字符串 '' 表示「未绑定」，永远不会触发动作；
 * - 角度方向遵循屏幕坐标：0 = 朝右（+X），正角速度 = 顺时针（向右转），负角速度 = 逆时针（向左转）；
 * - 两套底盘各自拥有独立的冲突池，允许跨方案复用同一物理键（例如 A 既是底盘 1 的左转键，也是底盘 2 炮台右转键）。
 */

export type HullControlMode = 'wasd' | 'tracks';
export type TurretControlMode = 'mouse' | 'keys';
export type MouseFireButton = 0 | 1 | 2;

export const WASD_ACTIONS = ['forward', 'backward', 'turnLeft', 'turnRight'] as const;
export const TRACK_ACTIONS = ['leftForward', 'leftBackward', 'rightForward', 'rightBackward'] as const;
/** 炮台控制 2 双键：配合底盘控制 1（WSAD）时生效 */
export const TURRET_WASD_ACTIONS = ['turretLeft', 'turretRight'] as const;
/** 炮台控制 2 双键：配合底盘控制 2（WESD 履带）时生效 */
export const TURRET_TRACK_ACTIONS = ['turretLeftTracks', 'turretRightTracks'] as const;
export const TURRET_KEY_ACTIONS = [...TURRET_WASD_ACTIONS, ...TURRET_TRACK_ACTIONS] as const;

export type WasdActionId = (typeof WASD_ACTIONS)[number];
export type TrackActionId = (typeof TRACK_ACTIONS)[number];
export type TurretKeyActionId = (typeof TURRET_KEY_ACTIONS)[number];
export type ActionId =
  | WasdActionId
  | TrackActionId
  | TurretKeyActionId
  | 'fire'
  | 'detector'
  | 'detectorVision';

export type KeyBindings = Record<ActionId, string>;

export const ACTION_IDS: readonly ActionId[] = [
  ...WASD_ACTIONS,
  ...TRACK_ACTIONS,
  ...TURRET_KEY_ACTIONS,
  'fire',
  'detector',
  'detectorVision',
];

export const ACTION_LABELS: Record<ActionId, string> = {
  forward: '前进',
  backward: '后退',
  turnLeft: '车体左转',
  turnRight: '车体右转',
  leftForward: '左履带前进',
  leftBackward: '左履带后退',
  rightForward: '右履带前进',
  rightBackward: '右履带后退',
  turretLeft: '炮台左转（配底盘1）',
  turretRight: '炮台右转（配底盘1）',
  turretLeftTracks: '炮台左转（配底盘2）',
  turretRightTracks: '炮台右转（配底盘2）',
  fire: '键盘开火键',
  detector: '主动探测',
  detectorVision: '探测视野',
};

export const ACTION_SHORT_LABELS: Record<ActionId, string> = {
  forward: '前进',
  backward: '后退',
  turnLeft: '左转',
  turnRight: '右转',
  leftForward: '左前',
  leftBackward: '左后',
  rightForward: '右前',
  rightBackward: '右后',
  turretLeft: '炮台左转',
  turretRight: '炮台右转',
  turretLeftTracks: '炮台左转',
  turretRightTracks: '炮台右转',
  fire: '开火',
  detector: '探测',
  detectorVision: '探测视野',
};

export function createDefaultKeyBindings(): KeyBindings {
  return {
    forward: 'KeyW',
    backward: 'KeyS',
    turnLeft: 'KeyA',
    turnRight: 'KeyD',
    leftForward: 'KeyW',
    leftBackward: 'KeyS',
    rightForward: 'KeyE',
    rightBackward: 'KeyD',
    turretLeft: 'KeyQ',
    turretRight: 'KeyE',
    turretLeftTracks: 'KeyQ',
    turretRightTracks: 'KeyA',
    fire: 'Space',
    detector: 'KeyF',
    detectorVision: 'KeyV',
  };
}

/**
 * 方向键驾驶备用映射（始终可用，不计入可改键位）：
 * - 方向键不需要玩家在设置页配置，也不依赖本地存档，解决「方向键按了没反应」；
 * - 若玩家已把某个方向键绑定给任意动作，则以玩家绑定为准，不重复抢占。
 */
export const WASD_ARROW_FALLBACK: Readonly<Record<WasdActionId, string>> = {
  forward: 'ArrowUp',
  backward: 'ArrowDown',
  turnLeft: 'ArrowLeft',
  turnRight: 'ArrowRight',
};

/** 当前底盘方案对应的炮台双键动作：[左转, 右转] */
export function turretActionsForHull(
  hullMode: HullControlMode,
): readonly [TurretKeyActionId, TurretKeyActionId] {
  return hullMode === 'wasd'
    ? [TURRET_WASD_ACTIONS[0], TURRET_WASD_ACTIONS[1]]
    : [TURRET_TRACK_ACTIONS[0], TURRET_TRACK_ACTIONS[1]];
}

export function isMouseFireButton(v: unknown): v is MouseFireButton {
  return v === 0 || v === 1 || v === 2;
}

export function formatMouseButton(button: number): string {
  if (button === 0) return '鼠标左键';
  if (button === 1) return '鼠标中键';
  if (button === 2) return '鼠标右键';
  return `鼠标键${button}`;
}

export function formatMouseButtonShort(button: number): string {
  if (button === 0) return '左键';
  if (button === 1) return '中键';
  if (button === 2) return '右键';
  return `键${button}`;
}

const NAMED_KEY_LABELS: Record<string, string> = {
  Space: '空格',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ShiftLeft: '左 Shift',
  ShiftRight: '右 Shift',
  ControlLeft: '左 Ctrl',
  ControlRight: '右 Ctrl',
  AltLeft: '左 Alt',
  AltRight: '右 Alt',
  MetaLeft: '左 Win',
  MetaRight: '右 Win',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  CapsLock: 'CapsLock',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Comma: ',',
  Period: '.',
  Slash: '/',
  NumpadAdd: '小键盘+',
  NumpadSubtract: '小键盘-',
  NumpadMultiply: '小键盘*',
  NumpadDivide: '小键盘/',
  NumpadDecimal: '小键盘.',
  NumpadEnter: '小键盘 Enter',
};

/** 把 KeyboardEvent.code 转成适合按钮显示的短标签 */
export function formatKeyCode(code: string): string {
  if (!code) return '未绑定';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad') && code.length === 7) {
    const tail = code.slice(6);
    if (/^[0-9]$/.test(tail)) return `小键盘${tail}`;
  }
  if (NAMED_KEY_LABELS[code]) return NAMED_KEY_LABELS[code];
  return code;
}

function isCodeString(v: unknown): v is string {
  return typeof v === 'string' && (v === '' || (v.trim().length > 0 && v.length <= 40 && v !== 'Escape'));
}

/** 清洗绑定表：保留显式 ''（未绑定），缺失或非法字段回退到默认键 */
export interface NormalizeKeyBindingsOptions {
  /**
   * 是否把旧版的方向键移动 / 方向键炮台存档迁回默认键。
   * 玩家操作方案使用 true（旧存档清洗）；操控调试台使用 false（允许玩家把任意动作改绑到方向键）。
   */
  migrateLegacyArrowBindings?: boolean;
}

export function normalizeKeyBindings(
  raw: unknown,
  options: NormalizeKeyBindingsOptions = {},
): KeyBindings {
  const migrateLegacyArrowBindings = options.migrateLegacyArrowBindings ?? true;
  const defaults = createDefaultKeyBindings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const r = raw as Record<string, unknown>;
  const out = { ...defaults };
  // 旧版存档的炮台键是 ←/→ 且没有按底盘区分的履带炮台键：旧默认自动迁移为 Q/E + Q/A
  const legacyTurretDefaults =
    migrateLegacyArrowBindings &&
    r.turretLeft === 'ArrowLeft' &&
    r.turretRight === 'ArrowRight' &&
    r.turretLeftTracks === undefined &&
    r.turretRightTracks === undefined;
  for (const id of ACTION_IDS) {
    if (legacyTurretDefaults && (TURRET_KEY_ACTIONS as readonly string[]).includes(id)) continue;
    const v = r[id];
    if (isCodeString(v)) out[id] = v;
  }
  if (migrateLegacyArrowBindings) {
    // 旧版 / 玩家操作方案可能把移动默认存成方向键；将纯方向键的移动绑定迁回 WSAD 默认。
    const wasdArrowDefaults: Partial<Record<ActionId, string>> = {
      forward: 'ArrowUp',
      backward: 'ArrowDown',
      turnLeft: 'ArrowLeft',
      turnRight: 'ArrowRight',
    };
    for (const [id, arrow] of Object.entries(wasdArrowDefaults) as Array<[ActionId, string]>) {
      if (out[id] === arrow) out[id] = defaults[id];
    }
    const trackArrowLegacy = (['leftForward', 'leftBackward', 'rightForward', 'rightBackward'] as const).some(
      (id) => out[id].startsWith('Arrow'),
    );
    if (trackArrowLegacy) {
      out.leftForward = defaults.leftForward;
      out.leftBackward = defaults.leftBackward;
      out.rightForward = defaults.rightForward;
      out.rightBackward = defaults.rightBackward;
    }
    // 同一批旧存档里炮台键也常是 ←/→：若按 ArrowLeft/ArrowRight 成对出现，一并迁回 Q/E + Q/A。
    const turretArrowLegacy =
      out.turretLeft === 'ArrowLeft' &&
      out.turretRight === 'ArrowRight' &&
      (r.turretLeftTracks === undefined || String(r.turretLeftTracks).startsWith('Arrow')) &&
      (r.turretRightTracks === undefined || String(r.turretRightTracks).startsWith('Arrow'));
    if (turretArrowLegacy) {
      out.turretLeft = defaults.turretLeft;
      out.turretRight = defaults.turretRight;
      out.turretLeftTracks = defaults.turretLeftTracks;
      out.turretRightTracks = defaults.turretRightTracks;
    }
  }
  // 旧版存档没有 detector / detectorVision 字段：默认补 F / V；
  // 若对应默认键已被玩家自定义给其他动作，则保留原键并把新动作留空待改键
  const legacyGlobalDefaults: Array<[ActionId, string]> = [
    ['detector', defaults.detector],
    ['detectorVision', defaults.detectorVision],
  ];
  for (const [id, defaultCode] of legacyGlobalDefaults) {
    if (r[id] === undefined) {
      const taken = ACTION_IDS.some((other) => other !== id && out[other] === defaultCode);
      if (taken) out[id] = '';
    }
  }
  // 键位冲突清洗：移动四键必须存在且互不相同（旧存档 / 手改存档可能把多个动作绑到同一键）。
  const movementIds = ['forward', 'backward', 'turnLeft', 'turnRight'] as const;
  const movementKeys = new Set<string>();
  for (const id of movementIds) {
    if (!out[id] || movementKeys.has(out[id])) {
      const candidates = [defaults[id], ...movementIds.map((other) => defaults[other]), 'KeyW', 'KeyS', 'KeyA', 'KeyD'];
      out[id] = candidates.find((code) => code && !movementKeys.has(code)) ?? defaults[id];
    }
    movementKeys.add(out[id]);
  }
  // 开火 / 探测不得占用移动键，否则按前进会误触开火或探测；冲突时优先保留移动并恢复默认。
  for (const id of ['fire', 'detector', 'detectorVision'] as const) {
    if (out[id] && movementKeys.has(out[id])) {
      out[id] = movementKeys.has(defaults[id]) ? '' : defaults[id];
    }
  }
  return out;
}

export interface KeyBindingProfile {
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
}

export function serializeKeyBindings(bindings: KeyBindings, mouseFireButton: MouseFireButton = 0): string {
  return JSON.stringify(
    {
      kind: 'tank-key-bindings',
      version: 2,
      bindings: normalizeKeyBindings(bindings),
      mouseFireButton: isMouseFireButton(mouseFireButton) ? mouseFireButton : 0,
    },
    null,
    2,
  );
}

export function parseKeyBindingProfile(json: string | null): KeyBindingProfile {
  const fallback: KeyBindingProfile = { bindings: createDefaultKeyBindings(), mouseFireButton: 0 };
  if (!json) return fallback;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    const r = parsed as Record<string, unknown>;
    const rawBindings = r.kind === 'tank-key-bindings' ? r.bindings : r;
    return {
      bindings: normalizeKeyBindings(rawBindings),
      mouseFireButton: isMouseFireButton(r.mouseFireButton) ? r.mouseFireButton : 0,
    };
  } catch {
    return fallback;
  }
}

export function parseKeyBindingsJson(json: string | null): KeyBindings {
  return parseKeyBindingProfile(json).bindings;
}

/** 当前模式组合下会同时生效的动作列表（含键盘开火键与探测器键，用于冲突检查与界面高亮） */
export function activeActionIds(hullMode: HullControlMode, turretMode: TurretControlMode): ActionId[] {
  const hull = hullMode === 'wasd' ? [...WASD_ACTIONS] : [...TRACK_ACTIONS];
  const turret: ActionId[] = turretMode === 'keys' ? [...turretActionsForHull(hullMode)] : [];
  return [...hull, ...turret, 'fire', 'detector'];
}

/** 某一套底盘方案对应的完整按键上下文（底盘键 + 配套炮台双键 + 开火键 + 探测器键 + 探测视野键） */
function contextPool(hullMode: HullControlMode): ActionId[] {
  const hull = hullMode === 'wasd' ? [...WASD_ACTIONS] : [...TRACK_ACTIONS];
  return [...hull, ...turretActionsForHull(hullMode), 'fire', 'detector', 'detectorVision'];
}

function isWasdContextAction(action: ActionId): boolean {
  return (WASD_ACTIONS as readonly string[]).includes(action) || (TURRET_WASD_ACTIONS as readonly string[]).includes(action);
}

export interface RebindResult {
  bindings: KeyBindings;
  changed: boolean;
  cleared: ActionId[];
  message: string;
}

/**
 * 修改一个动作的绑定键：
 * - newCode 为 '' 时清空该动作绑定；
 * - 冲突只在「同一套操作方案上下文」内检查：底盘 1（WSAD + QE + 开火 + 探测 + 探测视野）
 *   与底盘 2（WESD + QA + 开火 + 探测 + 探测视野）互不冲突；
 * - 键盘开火键、探测器键与探测视野键同时被两套方案使用，因此改它们时会同时检查两套上下文；
 * - 若 newCode 已被同一冲突池里的其他动作占用，采用「抢占清空」：新动作获得该键，原占用动作变为未绑定，
 *   避免连锁交换把别的模式也搞乱；返回 cleared 列表供界面提示与撤销。
 */
export function rebindKey(
  current: KeyBindings,
  action: ActionId,
  newCode: string,
  options: NormalizeKeyBindingsOptions = {},
): RebindResult {
  const next = normalizeKeyBindings(current, options);
  if (newCode === 'Escape') {
    return {
      bindings: next,
      changed: false,
      cleared: [],
      message: 'Esc 为取消改键保留键，未修改绑定',
    };
  }
  const code = typeof newCode === 'string' && newCode.trim() !== '' && newCode.length <= 40 ? newCode : '';
  const oldCode = next[action];

  // 收集本动作涉及的冲突池：底盘 1 组、底盘 2 组、或两套都查（开火键 / 探测器键 / 探测视野键）
  const pools: ActionId[][] =
    action === 'fire' || action === 'detector' || action === 'detectorVision'
      ? [contextPool('wasd'), contextPool('tracks')]
      : [isWasdContextAction(action) ? contextPool('wasd') : contextPool('tracks')];

  const clearedSet = new Set<ActionId>();
  if (code !== '') {
    for (const pool of pools) {
      for (const other of pool) {
        if (other !== action && next[other] === code && !clearedSet.has(other)) {
          clearedSet.add(other);
        }
      }
    }
  }

  const cleared = ACTION_IDS.filter((id) => clearedSet.has(id));
  if (oldCode === code && cleared.length === 0) {
    return { bindings: next, changed: false, cleared: [], message: '按键未变化' };
  }

  next[action] = code;
  for (const other of cleared) next[other] = '';

  const keyText = code ? formatKeyCode(code) : '未绑定';
  const clearText = cleared.length
    ? `；已清空原占用该键的 ${cleared.map((id) => `「${ACTION_LABELS[id]}」`).join('、')}（可点「撤销」恢复）`
    : '';
  return {
    bindings: next,
    changed: true,
    cleared,
    message: `「${ACTION_LABELS[action]}」${code ? `已改为 ${keyText}` : '已清空绑定'}${clearText}`,
  };
}

/** 查询当前激活模式下是否有重复按键（正常操作后应为空，供自检与提示使用） */
export function findActiveConflicts(
  bindings: KeyBindings,
  hullMode: HullControlMode,
  turretMode: TurretControlMode,
): string[][] {
  const byCode = new Map<string, ActionId[]>();
  for (const id of activeActionIds(hullMode, turretMode)) {
    const code = bindings[id];
    if (!code) continue;
    const arr = byCode.get(code) ?? [];
    arr.push(id);
    byCode.set(code, arr);
  }
  const out: string[][] = [];
  for (const ids of byCode.values()) {
    if (ids.length > 1) out.push(ids.map((id) => `${ACTION_LABELS[id]}(${formatKeyCode(bindings[id])})`));
  }
  return out;
}

export function isActionPressed(pressed: ReadonlySet<string>, code: string): boolean {
  return code !== '' && pressed.has(code);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export interface ChassisIntent {
  /** 线驱动输入：正 = 前进，负 = 后退（wasd 模式直接驱动；tracks 模式为左右履带均值，仅作显示） */
  drive: number;
  /** 转向输入：正 = 向右/顺时针，负 = 向左/逆时针（wasd 直接驱动；tracks 模式为左右差值的一半） */
  turn: number;
  /** 左履带油门 -1 / 0 / +1 */
  leftTrack: number;
  /** 右履带油门 -1 / 0 / +1 */
  rightTrack: number;
}

/** 把当前按下的物理键集合解析为底盘控制意图 */
export function resolveChassisIntent(
  pressed: ReadonlySet<string>,
  bindings: KeyBindings,
  hullMode: HullControlMode,
): ChassisIntent {
  const down = (id: ActionId): number => (isActionPressed(pressed, bindings[id]) ? 1 : 0);
  // 方向键备用驾驶：若玩家已把某个方向键绑定给任意动作，则尊重玩家绑定，不再抢占该键。
  const boundCodes = new Set(Object.values(bindings).filter(Boolean));
  const arrowDown = (id: WasdActionId): number => {
    const arrow = WASD_ARROW_FALLBACK[id];
    return !boundCodes.has(arrow) && pressed.has(arrow) ? 1 : 0;
  };
  if (hullMode === 'wasd') {
    const drive = down('forward') + arrowDown('forward') - down('backward') - arrowDown('backward');
    const turn = down('turnRight') + arrowDown('turnRight') - down('turnLeft') - arrowDown('turnLeft');
    return {
      drive,
      turn,
      leftTrack: clamp(drive + turn, -1, 1),
      rightTrack: clamp(drive - turn, -1, 1),
    };
  }
  // 履带模式同样支持方向键：↑↓ = 双侧同进同退，←→ = 原地左右转向。
  const leftTrack = clamp(
    down('leftForward') -
      down('leftBackward') +
      arrowDown('forward') -
      arrowDown('backward') -
      arrowDown('turnLeft') +
      arrowDown('turnRight'),
    -1,
    1,
  );
  const rightTrack = clamp(
    down('rightForward') -
      down('rightBackward') +
      arrowDown('forward') -
      arrowDown('backward') +
      arrowDown('turnLeft') -
      arrowDown('turnRight'),
    -1,
    1,
  );
  return {
    drive: (leftTrack + rightTrack) / 2,
    turn: (leftTrack - rightTrack) / 2,
    leftTrack,
    rightTrack,
  };
}

/** 炮台控制 2 双键转向意图：+1 向右（顺时针），-1 向左（逆时针），同时按或松开为 0；右转键随底盘方案切换 */
export function resolveTurretKeyTurn(
  pressed: ReadonlySet<string>,
  bindings: KeyBindings,
  hullMode: HullControlMode = 'wasd',
): number {
  const [leftId, rightId] = turretActionsForHull(hullMode);
  const left = isActionPressed(pressed, bindings[leftId]) ? 1 : 0;
  const right = isActionPressed(pressed, bindings[rightId]) ? 1 : 0;
  return right - left;
}

/** 开火判定：炮台控制 1 只认鼠标开火键；炮台控制 2 只认键盘开火键 */
export function resolveFireHeld(
  turretMode: TurretControlMode,
  pressed: ReadonlySet<string>,
  bindings: KeyBindings,
  mouseFireHeld: boolean,
): boolean {
  return turretMode === 'mouse' ? mouseFireHeld : isActionPressed(pressed, bindings.fire);
}

/** 探测器主动技能键：所有操作组合下始终生效；按住探测，松开进入冷却 */
export function resolveDetectorHeld(pressed: ReadonlySet<string>, bindings: KeyBindings): boolean {
  return isActionPressed(pressed, bindings.detector);
}

/** 探测视野开关键：所有操作组合下始终生效；GameApp 用按下沿切换 open / closed */
export function resolveDetectorVisionHeld(pressed: ReadonlySet<string>, bindings: KeyBindings): boolean {
  return isActionPressed(pressed, bindings.detectorVision);
}

export function isHullControlMode(v: unknown): v is HullControlMode {
  return v === 'wasd' || v === 'tracks';
}

export function isTurretControlMode(v: unknown): v is TurretControlMode {
  return v === 'mouse' || v === 'keys';
}
