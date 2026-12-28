/**
 * 按键操控调试台（挂载于 control-debug.html）
 *
 * 操作方案（2 × 2 组合，可随时切换）：
 * - 底盘控制 1（wasd）：W 前进 / S 后退 / A 左转 / D 右转；
 * - 底盘控制 2（tracks）：W 左履带前 / S 左履带后 / E 右履带前 / D 右履带后（履带分开）；
 * - 炮台控制 1（mouse）：鼠标移动控制炮台转动，鼠标开火键（默认左键）开火；
 * - 炮台控制 2（keys）：Q 左转，右转键随底盘切换（配底盘 1 默认 E，配底盘 2 默认 A），键盘开火键（默认空格）开火；
 * - 所有动作键（含鼠标开火键）均可点击修改，配置自动保存在浏览器本地；
 * - 车辆与炮塔动力学来自 src/unit（内部经 src/bridge 连接底盘与炮台），本层只做输入映射与调试可视化；
 * - 弹道严格直线匀速：撞墙立即被墙体阻挡销毁（wallHits 计数），命中靶甲按 DEF 结算后消散，绝不反弹。
 */

import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  normalizeUnitBlueprint,
  parseLocalSession,
  parseUnitBlueprint,
  type AssembledUnit,
  type UnitBlueprint,
} from '../unit';
import {
  getChassisSlotCount,
  getRotatedTurretSlotPlacement,
  getTurretPlatformPlacement,
} from '../chassis/mount';
import { WEAPON_CATALOG, WEAPON_ORDER, weaponAccentColor } from '../weapons/catalog';
import { maxFlightDistance } from '../weapons/formulas';
import type { WeaponKind } from '../weapons/types';
import {
  ACTION_IDS,
  ACTION_LABELS,
  ACTION_SHORT_LABELS,
  TRACK_ACTIONS,
  TURRET_TRACK_ACTIONS,
  TURRET_WASD_ACTIONS,
  WASD_ACTIONS,
  createDefaultKeyBindings,
  findActiveConflicts,
  formatKeyCode,
  formatMouseButton,
  formatMouseButtonShort,
  isActionPressed,
  isHullControlMode,
  isMouseFireButton,
  isTurretControlMode,
  parseKeyBindingProfile,
  rebindKey,
  resolveChassisIntent,
  resolveDetectorHeld,
  resolveFireHeld,
  resolveTurretKeyTurn,
  serializeKeyBindings,
  turretActionsForHull,
  type ActionId,
  type HullControlMode,
  type KeyBindings,
  type MouseFireButton,
  type TurretControlMode,
} from './bindings';
import {
  ARENA_CAMERA_CONFIG,
  applyArenaWheel,
  cameraViewport,
  createArenaCamera,
  requestArenaOverview,
  resetArenaCamera,
  updateArenaCamera,
  type ArenaCameraState,
} from './camera';
import {
  CONTROL_DEBUG_STORAGE_KEY,
  parseControlSettings,
  serializeControlSettings,
  type ControlDebugSettings,
} from './settings';
import {
  angleDifference,
  clamp,
  createVehicleSimState,
  degToRad,
  radToDeg,
  segmentCircleT,
  segmentRectT,
  stepVehicle,
  syncTurretSlots,
  wrapAngle,
  type HullDynamics,
  type RectObstacle,
  type TurretSlotDynamics,
  type VehicleSimState,
} from './vehicleSim';
import {
  renderArena,
  renderGauge,
  type RenderFloat,
  type RenderShell,
  type RenderSpark,
  type TrailPoint,
} from './renderDebugCanvas';

type ProfileId = UnitBlueprint['profile'];

const STORAGE_KEY = CONTROL_DEBUG_STORAGE_KEY;
const PLAYGROUND_DRAFT_KEY = 'tank.unitPlayground.draft.v1';

const WORLD_W = 28;
const WORLD_H = 18;
const CELL = 40;
const ARENA_W = WORLD_W * CELL;
const ARENA_H = WORLD_H * CELL;
const TRAIL_MAX_AGE = 6;

const SPAWN = { x: 4.5, y: 9 };
const INTERIOR_BOUNDS = { minX: 1, maxX: WORLD_W - 1, minY: 1, maxY: WORLD_H - 1 };

const BORDER_WALLS: readonly RectObstacle[] = [
  { x: 0, y: 0, w: WORLD_W, h: 1 },
  { x: 0, y: WORLD_H - 1, w: WORLD_W, h: 1 },
  { x: 0, y: 0, w: 1, h: WORLD_H },
  { x: WORLD_W - 1, y: 0, w: 1, h: WORLD_H },
];

const INTERIOR_WALLS: readonly RectObstacle[] = [
  { x: 10, y: 3, w: 1.1, h: 4 },
  { x: 10, y: 11, w: 1.1, h: 4 },
  { x: 18, y: 6.5, w: 1.2, h: 5 },
];

const ALL_WALLS: readonly RectObstacle[] = [...BORDER_WALLS, ...INTERIOR_WALLS];

const PROFILE_LABELS: Record<ProfileId, string> = {
  'armored-car': '装甲车',
  'light-tank': '轻型坦克',
  'medium-tank': '中型坦克',
  'heavy-tank': '重型坦克',
};

const GAME_RESERVED_CODES = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

const VIRTUAL_KBD_ROWS: readonly (readonly string[])[] = [
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN'],
  ['Space', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'],
];

interface WeaponSlotSim {
  slotIndex: number;
  sig: string;
  ammo: number;
  cooldown: number;
  reloadLeft: number;
  recoil: number;
}

interface TargetDummy {
  id: number;
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  respawnAt: number;
}

interface CombatStats {
  shots: number;
  contacts: number;
  wallHits: number;
  kills: number;
  totalDamage: number;
}

interface BindSnapshot {
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName !== 'INPUT') return false;
  // 滑块 / 复选框 / 按钮不是文字输入：聚焦它们时仍应允许 WASD 驾驶
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(
    (target as HTMLInputElement).type,
  );
}

function hasNativeTwoSlots(profile: ProfileId): boolean {
  return profile === 'medium-tank' || profile === 'heavy-tank';
}

function createPresetBlueprint(s: ControlDebugSettings): UnitBlueprint {
  const bp = createDefaultUnitBlueprint(s.profile, `${PROFILE_LABELS[s.profile]}操控测试车`);
  bp.slots[0] = createSlotAssembly(s.primaryWeapon);
  if (bp.slots.length > 1) {
    bp.slots[1] = createSlotAssembly('machine-gun', { installed: s.secondaryEnabled });
  }
  bp.turretSpeedScale = s.turretSpeedScale;
  return bp;
}

export class ControlDebugApp {
  private readonly root: HTMLElement;
  private settings: ControlDebugSettings;
  private blueprint: UnitBlueprint;
  private assembled: AssembledUnit;
  private hullDyn: HullDynamics;
  private turretDyn: TurretSlotDynamics[];
  /** 全部炮塔共用的转动平台动力学（所有已装炮塔合并为一个平台方向机） */
  private platformDyn: TurretSlotDynamics;

  private sim: VehicleSimState = createVehicleSimState(SPAWN.x, SPAWN.y, []);
  private readonly pressedCodes = new Set<string>();
  private mouseFireHeld = false;
  private pointerInside = false;
  private pointerNormX = 0.5;
  private pointerNormY = 0.5;
  private mouseGridX = 14;
  private mouseGridY = 9;
  private lastPressedCode = '';
  private lastPressedSignature = '';
  private readonly camera: ArenaCameraState = createArenaCamera(ARENA_W, ARENA_H);
  private cameraActivity = false;
  private lastZoomBadgeText = '';

  private weaponSims: WeaponSlotSim[] = [];
  private shells: RenderShell[] = [];
  private shellsMeta: { traveled: number; maxDistance: number; slotIndex: number }[] = [];
  private sparks: RenderSpark[] = [];
  private floats: RenderFloat[] = [];
  private trails: TrailPoint[] = [];
  private targets: TargetDummy[] = [];
  private stats: CombatStats = { shots: 0, contacts: 0, wallHits: 0, kills: 0, totalDamage: 0 };

  private trackPhaseL = 0;
  private trackPhaseR = 0;
  private simTime = 0;
  private fps = 60;
  private paused = false;

  private capturingAction: ActionId | null = null;
  private capturingMouseFire = false;
  private suppressContextMenuUntil = 0;
  private bindHistory: BindSnapshot[] = [];
  private bindMessage = '点击任意键位按钮，然后直接按下新按键即可修改；鼠标开火键同样可改。';
  private bindMessageKind: 'info' | 'ok' | 'warn' = 'info';

  private arenaCanvas!: HTMLCanvasElement;
  private arenaCtx!: CanvasRenderingContext2D;
  private gaugeCanvas!: HTMLCanvasElement;
  private gaugeCtx!: CanvasRenderingContext2D;
  private dpr = 1;
  private gaugeDpr = 1;

  private bindKeyButtons: { action: ActionId; el: HTMLButtonElement }[] = [];
  private livePills: { action: ActionId; el: HTMLElement }[] = [];
  private vkeyEls: { code: string; el: HTMLElement }[] = [];

  private rafId = 0;
  private lastTime = 0;
  private uiAccum = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings = parseControlSettings(this.readLocalSettings());
    this.blueprint = createPresetBlueprint(this.settings);
    this.assembled = assembleUnit(this.blueprint);
    this.hullDyn = this.makeHullDynamics();
    this.turretDyn = this.makeTurretDynamics();
    this.platformDyn = this.makePlatformDynamics();
    this.sim = createVehicleSimState(SPAWN.x, SPAWN.y, this.turretDyn.map((t) => t.index));

    // 防御外部/旧版 localStorage 产生当前模式冲突：按动作顺序自动清空重复占用
    if (findActiveConflicts(this.settings.bindings, this.settings.hullMode, this.settings.turretMode).length > 0) {
      this.dedupeActiveBindings();
      this.bindMessage = '检测到上次保存的键位在当前模式下有重复占用，已自动清理重复项。';
      this.bindMessageKind = 'warn';
    }

    this.buildSkeleton();
    this.initTargets();
    this.syncWeaponSims();
    this.bindEvents();
    this.syncAllStaticUi();

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    (window as unknown as { __controlDebug?: ControlDebugApp }).__controlDebug = this;
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('pointerdown', this.onWindowPointerDownCapture, true);
    window.removeEventListener('contextmenu', this.onWindowContextMenuCapture, true);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.root.removeEventListener('click', this.onRootClick);
    this.root.removeEventListener('input', this.onRootInput);
    this.root.removeEventListener('change', this.onRootChange);
    this.arenaCanvas.removeEventListener('wheel', this.onArenaWheel);
  }

  /* ───────────────────────── 持久化与组装 ───────────────────────── */

  private readLocalSettings(): string | null {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(STORAGE_KEY, serializeControlSettings(this.settings));
    } catch {
      // 本地存储不可用时仅保留当前会话设置
    }
  }

  private makeHullDynamics(): HullDynamics {
    const u = this.assembled;
    const s = u.summary;
    return {
      maxSpeed: s.maxSpeed,
      maxReverseSpeed: s.maxSpeed * 0.65,
      launchAcceleration: s.launchAcceleration,
      maxTurnSpeed: s.maxTurnSpeed,
      maxTurnAcceleration: s.maxTurnAcceleration,
      hullAccelerationAt: (v) => u.hullAccelerationAt(v),
      hullTurnAccelerationAt: (w) => u.hullTurnAccelerationAt(w),
    };
  }

  private makeTurretDynamics(): TurretSlotDynamics[] {
    const u = this.assembled;
    return u.slots
      .filter((s) => s.installed)
      .map((s) => ({
        index: s.index,
        maxTurnSpeed: s.maxTurnSpeed,
        maxTurnAcceleration: s.maxTurnAcceleration,
        turnAccelerationAt: (w) => u.turretTurnAccelerationAt(s.index, w),
      }));
  }

  /** 全部炮塔共用的转动平台动力学：所有已装炮塔固定在同一平台上，共用一个平台转角 */
  private makePlatformDynamics(): TurretSlotDynamics {
    const u = this.assembled;
    return {
      index: this.turretDyn[0]?.index ?? 0,
      maxTurnSpeed: u.platform.maxTurnSpeed,
      maxTurnAcceleration: u.platform.maxTurnAcceleration,
      turnAccelerationAt: (w) => u.platform.turnAccelerationAt(w),
    };
  }

  private rebuildAssembled(): void {
    this.assembled = assembleUnit(this.blueprint);
    this.settings.profile = this.blueprint.profile;
    this.settings.primaryWeapon = this.blueprint.slots[0]?.weaponId ?? this.settings.primaryWeapon;
    this.settings.turretSpeedScale = this.blueprint.turretSpeedScale ?? 1;
    this.settings.secondaryEnabled = Boolean(this.blueprint.slots[1]?.installed) && hasNativeTwoSlots(this.blueprint.profile);

    this.hullDyn = this.makeHullDynamics();
    this.turretDyn = this.makeTurretDynamics();
    this.platformDyn = this.makePlatformDynamics();
    syncTurretSlots(this.sim, this.turretDyn.map((t) => t.index));
    this.syncWeaponSims();
    this.saveSettings();
    this.syncStaticControls();
    this.syncLiveReadouts();
  }

  private syncWeaponSims(): void {
    const prev = new Map(this.weaponSims.map((w) => [w.slotIndex, w]));
    const next: WeaponSlotSim[] = [];
    for (const slot of this.assembled.slots) {
      if (!slot.installed || !slot.firepower) continue;
      const w = slot.firepower.weapon;
      const sig = `${slot.index}|${w.id}|${this.blueprint.slots[slot.index]?.installed}`;
      const old = prev.get(slot.index);
      if (old && old.sig === sig) next.push(old);
      else next.push({ slotIndex: slot.index, sig, ammo: w.magazineSize, cooldown: 0, reloadLeft: 0, recoil: 0 });
    }
    this.weaponSims = next;
  }

  /* ───────────────────────── 骨架与静态控件 ───────────────────────── */

  private buildSkeleton(): void {
    this.root.innerHTML = `
      <section class="cd-modebar" aria-label="操作方案选择">
        <div class="cd-mode-group">
          <div class="cd-mode-title"><span>1</span> 底盘控制方式</div>
          <div class="cd-mode-cards" role="group" aria-label="底盘控制方式">
            <button type="button" class="cd-mode-card" data-hull-mode="wasd">
              <em class="cd-mode-kicker">底盘控制 1</em>
              <strong>WSAD 转向驾驶</strong>
              <span class="cd-mode-keys" data-mode-keys="hull-wasd"></span>
              <small>W/S 前进后退 · A/D 左右转向</small>
            </button>
            <button type="button" class="cd-mode-card" data-hull-mode="tracks">
              <em class="cd-mode-kicker">底盘控制 2</em>
              <strong>WESD 履带分开</strong>
              <span class="cd-mode-keys" data-mode-keys="hull-tracks"></span>
              <small>左右履带独立驱动：同前直行 · 交叉原地转向</small>
            </button>
          </div>
        </div>
        <div class="cd-mode-group">
          <div class="cd-mode-title"><span>2</span> 炮台控制方式</div>
          <div class="cd-mode-cards" role="group" aria-label="炮台控制方式">
            <button type="button" class="cd-mode-card" data-turret-mode="mouse">
              <em class="cd-mode-kicker">炮台控制 1</em>
              <strong>鼠标瞄准 · 左键开火</strong>
              <span class="cd-mode-keys" data-mode-keys="turret-mouse"></span>
              <small>移动鼠标控制炮台转动 · 鼠标开火键开火</small>
            </button>
            <button type="button" class="cd-mode-card" data-turret-mode="keys">
              <em class="cd-mode-kicker">炮台控制 2</em>
              <strong>双键转动 · 空格开火</strong>
              <span class="cd-mode-keys" data-mode-keys="turret-keys"></span>
              <small>Q 左转 · 右转键随底盘切换：QE（底盘1）/ QA（底盘2）</small>
            </button>
          </div>
        </div>
        <div class="cd-mode-side">
          <div class="cd-speed-row" role="group" aria-label="模拟速度">
            <span class="cd-side-label">速度</span>
            ${[1, 0.5, 0.25].map((v) => `<button type="button" class="cd-chip-btn" data-time-scale="${v}">${v === 1 ? '1× 原速' : `${v}× 慢放`}</button>`).join('')}
          </div>
          <div class="cd-btn-row">
            <button type="button" class="cd-btn" data-action="toggle-pause" id="cd-pause-btn">暂停物理</button>
            <button type="button" class="cd-btn primary" data-action="reset-vehicle">重置车辆</button>
          </div>
          <div class="cd-btn-row">
            <button type="button" class="cd-btn" data-action="align-turret">炮塔对齐车头</button>
            <button type="button" class="cd-btn ghost" data-action="clear-trails">清空轨迹</button>
          </div>
        </div>
      </section>

      <div class="cd-grid">
        <div class="cd-col cd-col-left">
          <section class="cd-panel" aria-label="按键绑定设置">
            <div class="cd-panel-head">
              <h3>按键绑定 <span class="cd-tag">点击即改</span></h3>
              <div class="cd-mini-actions">
                <button type="button" class="cd-mini-btn" data-action="undo-bind" id="cd-undo-btn" title="撤销上一次改键">撤销</button>
                <button type="button" class="cd-mini-btn" data-action="reset-bindings" title="全部恢复默认按键">全部默认</button>
              </div>
            </div>
            <div id="cd-bind-msg" class="cd-bind-msg info" role="status"></div>
            <div id="cd-binding-groups"></div>
            <p class="cd-hint" style="margin-top:8px">
              改键规则：直接按下想用的键；若与同一操作方案内的键冲突，原占用动作会变为「未绑定」并在上方提示（可点「撤销」恢复）。
              改键时 <b>Esc</b> 取消，<b>Backspace / Delete</b> 清空该项绑定。两套底盘方案各自独立，允许跨方案复用同一物理键（如 A 既是底盘 1 左转，也是底盘 2 的炮台右转）。
            </p>
            <details class="cd-io-details">
              <summary>按键配置 JSON 导入 / 导出</summary>
              <textarea id="cd-bind-json" class="cd-textarea" rows="5" spellcheck="false" placeholder="点击导出查看当前按键 JSON，或粘贴 JSON 后点击导入"></textarea>
              <div class="cd-btn-row" style="margin-top:6px">
                <button type="button" class="cd-btn small" data-action="export-bindings">导出到文本框</button>
                <button type="button" class="cd-btn small" data-action="import-bindings">从文本框导入</button>
              </div>
            </details>
          </section>

          <section class="cd-panel" aria-label="测试车辆参数">
            <h3>测试车辆与手感 <span class="cd-tag">真实公式</span></h3>
            <div class="cd-field-label">底盘预设（切换会重置为标准搭配）</div>
            <div class="cd-profile-grid" id="cd-profile-grid">
              ${(['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'] as ProfileId[])
                .map((p) => `<button type="button" class="cd-chip-btn" data-profile="${p}">${PROFILE_LABELS[p]}</button>`)
                .join('')}
            </div>
            <label class="cd-field-row">
              <span>主炮位武器</span>
              <select id="cd-weapon-select" class="cd-select">
                ${WEAPON_ORDER.map((id) => `<option value="${id}">${WEAPON_CATALOG[id].name} · ${WEAPON_CATALOG[id].mass}t</option>`).join('')}
              </select>
            </label>
            <label class="cd-check-row" id="cd-secondary-wrap">
              <input type="checkbox" id="cd-secondary-check" />
              <span>挂载副炮塔（机枪塔，联动测试多炮塔转速差）</span>
            </label>
            <label class="cd-slider-row">
              <span class="cd-slider-head">炮塔转速总倍率 <b id="cd-ts-out"></b></span>
              <input type="range" min="0.2" max="2.5" step="0.05" data-cd-slider="turretSpeedScale" id="cd-ts-slider" />
            </label>
            <label class="cd-slider-row">
              <span class="cd-slider-head">左右履带中心距 <b id="cd-tg-out"></b></span>
              <input type="range" min="0.8" max="3" step="0.05" data-cd-slider="trackGauge" id="cd-tg-slider" />
            </label>
            <label class="cd-field-row">
              <span>靶甲防御档位</span>
              <select id="cd-defense-select" class="cd-select">
                <option value="72">薄甲 DEF 72</option>
                <option value="162">中甲 DEF 162</option>
                <option value="216">重甲 DEF 216</option>
              </select>
            </label>
            <button type="button" class="cd-btn small" data-action="load-playground-draft" style="width:100%; margin-top:8px">
              读取「自由组装页」当前草稿来试驾
            </button>
            <div id="cd-assemble-summary" class="cd-hint" style="margin-top:6px"></div>
          </section>
        </div>

        <div class="cd-col cd-col-center">
          <section class="cd-panel cd-arena-panel">
            <div class="cd-live-keys" id="cd-live-keys" aria-label="当前生效按键实时状态"></div>
            <div class="cd-canvas-wrap">
              <canvas id="cd-arena" width="${ARENA_W}" height="${ARENA_H}" tabindex="0" aria-label="坦克操控调试场地"></canvas>
              <div class="cd-canvas-badge" id="cd-canvas-badge"></div>
              <button type="button" class="cd-zoom-badge" id="cd-zoom-badge" data-action="reset-camera" title="鼠标滚轮缩放地图（1.0×–2.4×），点击此处立即回到全图视野">全图 1.0×</button>
            </div>
            <div class="cd-under-canvas">
              <span id="cd-mode-hint" class="cd-mode-hint"></span>
              <span id="cd-pressed-codes" class="cd-pressed-codes">按下物理键：无</span>
            </div>
          </section>
          <div class="cd-metrics" id="cd-metrics"></div>
          <div class="cd-fire-strip" id="cd-fire-strip"></div>
        </div>

        <div class="cd-col cd-col-right">
          <section class="cd-panel" aria-label="转向与履带仪">
            <h3>转向与履带仪 <span class="cd-tag">世界角独立</span></h3>
            <canvas id="cd-gauge" class="cd-gauge" width="300" height="272"></canvas>
            <div id="cd-angle-readout" class="cd-angle-readout"></div>
          </section>

          <section class="cd-panel" aria-label="实时键盘监视">
            <h3>实时键盘监视 <span class="cd-tag">无冲检测</span></h3>
            <div class="cd-kbd" id="cd-kbd">
              ${VIRTUAL_KBD_ROWS.map(
                (row) => `<div class="cd-kbd-row">${row
                  .map((code) => `<div class="cd-vkey ${code === 'Space' ? 'wide' : ''}" data-vkey="${code}">${formatKeyCode(code)}</div>`)
                  .join('')}</div>`,
              ).join('')}
            </div>
            <div class="cd-last-key" id="cd-last-key">最近按下：--</div>
            <div class="cd-legend-row">
              <span><i class="dot phys"></i>实键按下</span>
              <span><i class="dot bound"></i>底盘/开火键</span>
              <span><i class="dot turret"></i>炮台键</span>
              <span><i class="dot detector"></i>探测器键</span>
            </div>
            <p class="cd-hint">可同时按住 W+E、W+D、Q+A、F 等组合测试键盘多键无冲 / 鬼键。蓝点为当前方案底盘/开火键，黄点为当前方案炮台双键，绿点为始终生效的探测器键。</p>
          </section>

          <section class="cd-panel" aria-label="模式说明">
            <h3>当前操作方案逻辑</h3>
            <div class="cd-help-box" data-help-hull="wasd"></div>
            <div class="cd-help-box" data-help-hull="tracks"></div>
            <div class="cd-help-box" data-help-turret="mouse"></div>
            <div class="cd-help-box" data-help-turret="keys"></div>
            <div class="cd-help-box active" data-help-detector></div>
            <div class="cd-help-box active" data-help-camera>
              <b>地图视角</b>：鼠标移到场地上滚动滚轮缩放（<b>1.0× 全图</b> ～ <b>2.4× 局部跟随</b>），放大后视角随坦克平滑移动并限制在地图边界内；坦克静止、停火且无操作约 2.8 秒后自动平滑回到全图，滚轮操作后 1.2 秒内不计。点击画面右上角倍率可立即回到全图。
            </div>
            <p class="cd-hint" style="margin-top:6px">炮塔角速度受方向机加速度和最大转速限制（来自桥接组装），不是瞬移甩枪。弹丸直线飞行，撞墙即毁不反弹。</p>
          </section>
        </div>
      </div>
    `;

    this.arenaCanvas = this.mustQuery<HTMLCanvasElement>('#cd-arena');
    this.gaugeCanvas = this.mustQuery<HTMLCanvasElement>('#cd-gauge');
    const actx = this.arenaCanvas.getContext('2d');
    const gctx = this.gaugeCanvas.getContext('2d');
    if (!actx || !gctx) throw new Error('当前浏览器不支持 Canvas 2D');
    this.arenaCtx = actx;
    this.gaugeCtx = gctx;

    this.vkeyEls = Array.from(this.root.querySelectorAll<HTMLElement>('[data-vkey]')).map((el) => ({
      code: el.dataset.vkey ?? '',
      el,
    }));

    this.bindKeyButtons = [];
    this.renderBindings();
    this.rebuildLiveKeyPills();
  }

  private mustQuery<T extends HTMLElement>(selector: string): T {
    const el = this.root.querySelector<T>(selector);
    if (!el) throw new Error(`缺少界面元素 ${selector}`);
    return el;
  }

  /* ───────────────────────── 按键绑定 UI ───────────────────────── */

  private renderBindings(): void {
    const wrap = this.mustQuery('#cd-binding-groups');
    const defaults = createDefaultKeyBindings();
    const hm = this.settings.hullMode;
    const tm = this.settings.turretMode;
    const mouseBtn = formatMouseButton(this.settings.mouseFireButton);

    const groups: {
      key: string;
      title: string;
      subtitle: string;
      badge: string;
      idleBadge: string;
      active: boolean;
      actions: readonly ActionId[];
      enableHtml: string;
    }[] = [
      {
        key: 'wasd',
        title: '底盘控制 1 · WSAD',
        subtitle: 'W 前进 / S 后退 / A 左转 / D 右转',
        badge: '使用中',
        idleBadge: '未启用',
        active: hm === 'wasd',
        actions: WASD_ACTIONS,
        enableHtml: '<button type="button" class="cd-mini-btn accent" data-enable-hull="wasd">启用</button>',
      },
      {
        key: 'tracks',
        title: '底盘控制 2 · WESD 履带分开',
        subtitle: 'W 左前 / S 左后 · E 右前 / D 右后',
        badge: '使用中',
        idleBadge: '未启用',
        active: hm === 'tracks',
        actions: TRACK_ACTIONS,
        enableHtml: '<button type="button" class="cd-mini-btn accent" data-enable-hull="tracks">启用</button>',
      },
      {
        key: 'turret-wasd',
        title: '炮台控制 2 · QE 双键',
        subtitle: '配合底盘 1（WSAD）：Q 左转 / E 右转',
        badge: '使用中',
        idleBadge: '待命',
        active: tm === 'keys' && hm === 'wasd',
        actions: TURRET_WASD_ACTIONS,
        enableHtml: '<button type="button" class="cd-mini-btn accent" data-enable-combo="wasd">启用组合</button>',
      },
      {
        key: 'turret-tracks',
        title: '炮台控制 2 · QA 双键',
        subtitle: '配合底盘 2（WESD）：Q 左转 / A 右转',
        badge: '使用中',
        idleBadge: '待命',
        active: tm === 'keys' && hm === 'tracks',
        actions: TURRET_TRACK_ACTIONS,
        enableHtml: '<button type="button" class="cd-mini-btn accent" data-enable-combo="tracks">启用组合</button>',
      },
      {
        key: 'fire',
        title: '开火键',
        subtitle: `炮台控制 1 用${mouseBtn} · 炮台控制 2 用 ${formatKeyCode(this.settings.bindings.fire)}`,
        badge: '双模式',
        idleBadge: '',
        active: true,
        actions: ['fire'],
        enableHtml: '',
      },
      {
        key: 'detector',
        title: '探测器',
        subtitle: '按住探测，松开或到点进入冷却（红外 2s / 冷却 3s，雷达 2.5s / 冷却 4.5s）',
        badge: '始终生效',
        idleBadge: '',
        active: true,
        actions: ['detector'],
        enableHtml: '',
      },
    ];

    wrap.innerHTML = groups
      .map((g) => {
        let rows = g.actions
          .map((id) => {
            const code = this.settings.bindings[id];
            const capturing = this.capturingAction === id;
            const inner = capturing
              ? '<span class="cd-capture-text">请按下新键…</span>'
              : `<span class="cd-key-cap">${escapeHtml(formatKeyCode(code))}</span><span class="cd-key-code">${escapeHtml(code || '—')}</span>`;
            let note = '';
            if (g.key === 'tracks') note = ACTION_SHORT_LABELS[id];
            else if (id === 'fire') note = tm === 'keys' ? '炮台控制 2 当前生效' : '炮台控制 2 待命';
            else if (id === 'detector') note = '所有组合生效 · 按住探测';
            else if (g.key === 'turret-wasd' || g.key === 'turret-tracks') {
              const pairActive = tm === 'keys' && hm === (g.key === 'turret-wasd' ? 'wasd' : 'tracks');
              note = pairActive ? '当前生效' : '切换至对应组合后生效';
            }
            return `
              <div class="cd-bind-row ${capturing ? 'capturing' : ''}">
                <div class="cd-bind-label">
                  <span>${ACTION_LABELS[id]}</span>
                  ${note ? `<small>${escapeHtml(note)}</small>` : ''}
                </div>
                <div class="cd-bind-controls">
                  <button type="button" class="cd-key-btn ${capturing ? 'capturing' : ''} ${!code ? 'unbound' : ''}" data-bind-action="${id}" title="当前 code：${escapeHtml(code || '未绑定')}（点击修改）">
                    ${inner}
                  </button>
                  <button type="button" class="cd-mini-btn reset-one" data-reset-bind="${id}" title="恢复此项默认键（${escapeHtml(formatKeyCode(defaults[id]))}）">↺</button>
                </div>
              </div>`;
          })
          .join('');

        if (g.key === 'fire') {
          const cap = this.capturingMouseFire;
          const mouseInner = cap
            ? '<span class="cd-capture-text">请按鼠标键…</span>'
            : `<span class="cd-key-cap">${escapeHtml(mouseBtn)}</span><span class="cd-key-code">Mouse${this.settings.mouseFireButton}</span>`;
          rows += `
            <div class="cd-bind-row ${cap ? 'capturing' : ''}">
              <div class="cd-bind-label">
                <span>鼠标开火键</span>
                <small>${tm === 'mouse' ? '炮台控制 1 当前生效' : '炮台控制 1 待命'}</small>
              </div>
              <div class="cd-bind-controls">
                <button type="button" class="cd-key-btn ${cap ? 'capturing' : ''}" data-bind-mouse-fire="1" title="当前 Mouse${this.settings.mouseFireButton}（点击后按下鼠标左/中/右键修改）">
                  ${mouseInner}
                </button>
                <button type="button" class="cd-mini-btn reset-one" data-reset-mouse-fire="1" title="恢复默认鼠标左键">↺</button>
              </div>
            </div>`;
        }

        return `
          <div class="cd-bind-group ${g.active ? 'active-group' : 'idle-group'}">
            <div class="cd-bind-group-head">
              <div>
                <div class="cd-bind-group-title">${g.title} ${g.active ? `<span class="cd-live-badge">${g.badge}</span>` : `<span class="cd-idle-badge">${g.idleBadge}</span>`}</div>
                <div class="cd-bind-group-sub">${g.subtitle}</div>
              </div>
              <div class="cd-mini-actions">
                ${g.active ? '' : g.enableHtml}
                <button type="button" class="cd-mini-btn" data-reset-group="${g.key}" title="本组恢复默认">默认</button>
              </div>
            </div>
            <div class="cd-bind-rows">${rows}</div>
          </div>`;
      })
      .join('');

    this.bindKeyButtons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-bind-action]')).map((el) => ({
      action: (el.dataset.bindAction ?? 'fire') as ActionId,
      el,
    }));

    const undoBtn = this.root.querySelector<HTMLButtonElement>('#cd-undo-btn');
    if (undoBtn) undoBtn.disabled = this.bindHistory.length === 0;
    this.syncBindMessage();
    this.syncModeUi();
  }

  private snapshotBindings(): BindSnapshot {
    return { bindings: { ...this.settings.bindings }, mouseFireButton: this.settings.mouseFireButton };
  }

  private pushBindHistory(): void {
    this.bindHistory.push(this.snapshotBindings());
    if (this.bindHistory.length > 30) this.bindHistory.shift();
  }

  private syncBindMessage(): void {
    const el = this.mustQuery('#cd-bind-msg');
    el.className = `cd-bind-msg ${this.bindMessageKind}`;
    if (this.capturingMouseFire) {
      el.textContent = '正在为「鼠标开火键」改键：请按下鼠标左键 / 中键 / 右键（Esc 取消）';
      el.className = 'cd-bind-msg capturing';
      return;
    }
    if (this.capturingAction) {
      el.textContent = `正在为「${ACTION_LABELS[this.capturingAction]}」改键：请直接按下新按键（Esc 取消，Backspace/Delete 清空）`;
      el.className = 'cd-bind-msg capturing';
      return;
    }
    el.textContent = this.bindMessage;
  }

  private setBindMessage(text: string, kind: 'info' | 'ok' | 'warn' = 'info'): void {
    this.bindMessage = text;
    this.bindMessageKind = kind;
    this.syncBindMessage();
  }

  private startCapture(action: ActionId): void {
    this.capturingMouseFire = false;
    this.capturingAction = this.capturingAction === action ? null : action;
    this.pressedCodes.clear();
    this.renderBindings();
  }

  private startMouseFireCapture(): void {
    this.capturingAction = null;
    this.capturingMouseFire = !this.capturingMouseFire;
    this.pressedCodes.clear();
    this.renderBindings();
  }

  private applyRebind(action: ActionId, code: string): void {
    const result = rebindKey(this.settings.bindings, action, code, {
      migrateLegacyArrowBindings: false,
    });
    if (!result.changed) {
      this.capturingAction = null;
      this.renderBindings();
      this.setBindMessage(result.message, 'info');
      return;
    }
    this.pushBindHistory();
    this.settings.bindings = result.bindings;
    this.capturingAction = null;
    this.pressedCodes.clear();
    this.saveSettings();
    this.rebuildLiveKeyPills();
    this.renderBindings();
    this.setBindMessage(result.message, result.cleared.length > 0 ? 'warn' : 'ok');
  }

  private applyMouseFireButton(button: MouseFireButton): void {
    if (this.settings.mouseFireButton === button) {
      this.capturingMouseFire = false;
      this.renderBindings();
      this.setBindMessage('鼠标开火键未变化', 'info');
      return;
    }
    this.pushBindHistory();
    this.settings.mouseFireButton = button;
    this.capturingMouseFire = false;
    this.mouseFireHeld = false;
    this.saveSettings();
    this.rebuildLiveKeyPills();
    this.renderBindings();
    this.setBindMessage(`鼠标开火键已改为 ${formatMouseButton(button)}（炮台控制 1 生效）`, 'ok');
  }

  private resetMouseFireButton(): void {
    if (this.settings.mouseFireButton === 0) {
      this.capturingMouseFire = false;
      this.renderBindings();
      this.setBindMessage('鼠标开火键已是默认鼠标左键', 'info');
      return;
    }
    this.applyMouseFireButton(0);
  }

  private resetGroupBindings(group: string): void {
    const defaults = createDefaultKeyBindings();
    const groupIds: Record<string, readonly ActionId[]> = {
      wasd: WASD_ACTIONS,
      tracks: TRACK_ACTIONS,
      'turret-wasd': TURRET_WASD_ACTIONS,
      'turret-tracks': TURRET_TRACK_ACTIONS,
      fire: ['fire'],
      detector: ['detector'],
    };
    const ids = groupIds[group] ?? [];
    this.pushBindHistory();
    let next = { ...this.settings.bindings };
    for (const id of ids) {
      next = rebindKey(next, id, defaults[id], { migrateLegacyArrowBindings: false }).bindings;
    }
    this.settings.bindings = next;
    if (group === 'fire') this.settings.mouseFireButton = 0;
    this.capturingAction = null;
    this.capturingMouseFire = false;
    this.mouseFireHeld = false;
    this.pressedCodes.clear();
    this.saveSettings();
    this.rebuildLiveKeyPills();
    this.renderBindings();
    this.setBindMessage('本组按键已恢复默认', 'ok');
  }

  private dedupeActiveBindings(): void {
    let next = { ...this.settings.bindings };
    const seen = new Set<string>();
    // 保留靠前动作，重复占用后面动作的键清空；不修改未被激活的另一底盘组
    for (const id of this.activeDisplayActions()) {
      const code = next[id];
      if (!code) continue;
      if (seen.has(code)) next = { ...next, [id]: '' };
      else seen.add(code);
    }
    this.settings.bindings = next;
  }

  private activeDisplayActions(): ActionId[] {
    const hull = this.settings.hullMode === 'wasd' ? [...WASD_ACTIONS] : [...TRACK_ACTIONS];
    const tur: ActionId[] = this.settings.turretMode === 'keys' ? [...turretActionsForHull(this.settings.hullMode)] : [];
    return [...hull, ...tur, 'fire', 'detector'];
  }

  /** 当前组合下真正会驱动车辆/炮台/开火/探测的动作（用于按键按钮与虚拟键盘的按下高亮） */
  private liveInputActions(): ActionId[] {
    const hull = this.settings.hullMode === 'wasd' ? [...WASD_ACTIONS] : [...TRACK_ACTIONS];
    if (this.settings.turretMode !== 'keys') return [...hull, 'detector'];
    return [...hull, ...turretActionsForHull(this.settings.hullMode), 'fire', 'detector'];
  }

  private rebuildLiveKeyPills(): void {
    const wrap = this.mustQuery('#cd-live-keys');
    const b = this.settings.bindings;
    const hm = this.settings.hullMode;
    const tm = this.settings.turretMode;
    const hullIds: ActionId[] = hm === 'wasd' ? [...WASD_ACTIONS] : [...TRACK_ACTIONS];
    const pill = (id: ActionId, cls = ''): string => `
      <div class="cd-key-pill ${cls}" data-pill-action="${id}">
        <kbd>${escapeHtml(formatKeyCode(b[id]))}</kbd><span>${ACTION_SHORT_LABELS[id]}</span>
      </div>`;

    let html = `<div class="cd-live-group"><span class="cd-live-label">${hm === 'wasd' ? '底盘 1 · WSAD' : '底盘 2 · WESD'}</span>`;
    html += hullIds.map((id) => pill(id)).join('');
    html += '</div><div class="cd-live-sep" aria-hidden="true"></div>';

    if (tm === 'keys') {
      const [tl, tr] = turretActionsForHull(hm);
      html += `<div class="cd-live-group"><span class="cd-live-label">${hm === 'wasd' ? '炮台 2 · QE 双键' : '炮台 2 · QA 双键'}</span>`;
      html += pill(tl, 'turret-pill') + pill(tr, 'turret-pill') + pill('fire', 'fire-pill');
      html += '</div>';
    } else {
      html += `<div class="cd-live-group"><span class="cd-live-label">炮台 1 · 鼠标瞄准</span>`;
      html += `<div class="cd-key-pill turret-pill" data-pill-mouse-aim="1"><kbd>鼠标</kbd><span>控制转动</span></div>`;
      html += `<div class="cd-key-pill fire-pill" data-pill-mouse-fire="1"><kbd>${escapeHtml(formatMouseButtonShort(this.settings.mouseFireButton))}</kbd><span>开火</span></div>`;
      html += '</div>';
    }

    html += '<div class="cd-live-sep" aria-hidden="true"></div>';
    html += `<div class="cd-live-group"><span class="cd-live-label">探测器</span>${pill('detector', 'detector-pill')}</div>`;

    wrap.innerHTML = html;
    this.livePills = Array.from(wrap.querySelectorAll<HTMLElement>('[data-pill-action]')).map((el) => ({
      action: (el.dataset.pillAction ?? 'fire') as ActionId,
      el,
    }));
  }

  /* ───────────────────────── 模式切换与事件 ───────────────────────── */

  private setHullMode(mode: HullControlMode): void {
    if (this.settings.hullMode === mode) return;
    this.settings.hullMode = mode;
    this.capturingAction = null;
    this.capturingMouseFire = false;
    this.mouseFireHeld = false;
    this.pressedCodes.clear();
    this.dedupeActiveBindings();
    this.saveSettings();
    this.rebuildLiveKeyPills();
    this.renderBindings();
  }

  private setTurretMode(mode: TurretControlMode): void {
    if (this.settings.turretMode === mode) return;
    this.settings.turretMode = mode;
    this.capturingAction = null;
    this.capturingMouseFire = false;
    this.pressedCodes.clear();
    this.mouseFireHeld = false;
    this.dedupeActiveBindings();
    this.saveSettings();
    this.rebuildLiveKeyPills();
    this.renderBindings();
  }

  private syncModeUi(): void {
    const hm = this.settings.hullMode;
    const tm = this.settings.turretMode;
    const b = this.settings.bindings;
    const [tl, tr] = turretActionsForHull(hm);
    const key = (code: string): string => `<kbd>${escapeHtml(formatKeyCode(code))}</kbd>`;
    const mouseBtn = formatMouseButton(this.settings.mouseFireButton);
    const mouseShort = formatMouseButtonShort(this.settings.mouseFireButton);

    this.root.querySelectorAll<HTMLButtonElement>('[data-hull-mode]').forEach((btn) => {
      const active = btn.dataset.hullMode === hm;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-turret-mode]').forEach((btn) => {
      const active = btn.dataset.turretMode === tm;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-time-scale]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.timeScale) === this.settings.timeScale);
    });
    this.root.querySelectorAll<HTMLElement>('[data-help-hull]').forEach((el) => {
      el.classList.toggle('active', el.dataset.helpHull === hm);
    });
    this.root.querySelectorAll<HTMLElement>('[data-help-turret]').forEach((el) => {
      el.classList.toggle('active', el.dataset.helpTurret === tm);
    });

    // 模式卡片上的动态键帽（改键后立即同步；每个「键帽 + 标签」保持整体换行）
    const chip = (code: string, label: string): string =>
      `<span class="cd-key-chip"><kbd>${escapeHtml(code)}</kbd>${label}</span>`;
    const setModeKeys = (name: string, html: string): void => {
      const el = this.root.querySelector<HTMLElement>(`[data-mode-keys="${name}"]`);
      if (el) el.innerHTML = html;
    };
    setModeKeys(
      'hull-wasd',
      [
        chip(formatKeyCode(b.forward), '前进'),
        chip(formatKeyCode(b.backward), '后退'),
        chip(formatKeyCode(b.turnLeft), '左转'),
        chip(formatKeyCode(b.turnRight), '右转'),
      ].join(''),
    );
    setModeKeys(
      'hull-tracks',
      [
        chip(formatKeyCode(b.leftForward), '左前'),
        chip(formatKeyCode(b.leftBackward), '左后'),
        chip(formatKeyCode(b.rightForward), '右前'),
        chip(formatKeyCode(b.rightBackward), '右后'),
      ].join(''),
    );
    setModeKeys(
      'turret-mouse',
      `${chip('鼠标', '控制转动')}${chip(mouseShort, '开火')}`,
    );
    setModeKeys(
      'turret-keys',
      `${chip(formatKeyCode(b[tl]), '左转')}${chip(formatKeyCode(b[tr]), '右转')}${chip(formatKeyCode(b.fire), '开火')}`,
    );

    // 当前操作方案提示
    const hullText =
      hm === 'wasd'
        ? `${formatKeyCode(b.forward)} 前进 / ${formatKeyCode(b.backward)} 后退 / ${formatKeyCode(b.turnLeft)} 左转 / ${formatKeyCode(b.turnRight)} 右转`
        : `${formatKeyCode(b.leftForward)} 左前 / ${formatKeyCode(b.leftBackward)} 左后 / ${formatKeyCode(b.rightForward)} 右前 / ${formatKeyCode(b.rightBackward)} 右后`;
    const turretText =
      tm === 'mouse'
        ? `移动鼠标瞄准，${mouseBtn}开火`
        : `${formatKeyCode(b[tl])} 左转 / ${formatKeyCode(b[tr])} 右转，${formatKeyCode(b.fire)} 开火`;
    const hint = this.mustQuery('#cd-mode-hint');
    hint.innerHTML = `底盘 ${hm === 'wasd' ? '1 · WSAD' : '2 · WESD 履带'}：<b>${escapeHtml(hullText)}</b> ｜ 炮台 ${tm === 'mouse' ? '1 · 鼠标瞄准' : '2 · 双键转动'}：<b>${escapeHtml(turretText)}</b> ｜ 探测器：<b>按住 ${escapeHtml(formatKeyCode(b.detector))} 探测</b>`;

    // 方案说明文案（随改键动态更新）
    const setHelp = (selector: string, html: string): void => {
      const el = this.root.querySelector<HTMLElement>(selector);
      if (el) el.innerHTML = html;
    };
    setHelp(
      '[data-help-hull="wasd"]',
      `<b>底盘控制 1 · WSAD</b>：${key(b.forward)} 前进 / ${key(b.backward)} 后退沿车头方向加减速，${key(b.turnLeft)} 左转 / ${key(b.turnRight)} 右转直接改变车体转向角速度；松开前进/后退立即刹停，单按左转/右转只原地转不往前滑。`,
    );
    setHelp(
      '[data-help-hull="tracks"]',
      `<b>底盘控制 2 · WESD 履带分开</b>：${key(b.leftForward)} 只驱动左履带向前、${key(b.leftBackward)} 左履带向后、${key(b.rightForward)} 右履带向前、${key(b.rightBackward)} 右履带向后。两侧同前直行，交叉按（如 ${key(b.leftForward)}+${key(b.rightBackward)} 左前右后）原地转向；同侧互按（如 ${key(b.leftForward)}+${key(b.leftBackward)}）该侧抵消。`,
    );
    setHelp(
      '[data-help-turret="mouse"]',
      `<b>炮台控制 1 · 鼠标瞄准</b>：炮台独立转向鼠标指向的世界方向，车体转动不会把炮塔强行带走；${mouseBtn}开火。鼠标移出场外时炮台制动并保持当前朝向。虚线琥珀线 = 光标目标方向，实炮管 = 实际方向。`,
    );
    setHelp(
      '[data-help-turret="keys"]',
      `<b>炮台控制 2 · 双键转动</b>：配底盘 1（WSAD）时 ${key(b[TURRET_WASD_ACTIONS[0]])} 左转 / ${key(b[TURRET_WASD_ACTIONS[1]])} 右转；配底盘 2（WESD）时 ${key(b[TURRET_TRACK_ACTIONS[0]])} 左转 / ${key(b[TURRET_TRACK_ACTIONS[1]])} 右转。${key(b.fire)} 开火，鼠标位置不参与瞄准。当前生效：${key(b[tl])} 左转 / ${key(b[tr])} 右转。`,
    );
    setHelp(
      '[data-help-detector]',
      `<b>探测器 · 主动探测键</b>：按住 ${key(b.detector)} 开始探测（红外最长 2 秒 / 雷达最长 2.5 秒），松开或到点后进入冷却（红外 3 秒 / 雷达 4.5 秒），冷却结束需松开再按一次。所有操作组合下始终生效，与 ${key(b.fire)} 开火、炮台双键互不抢占；推荐默认 F 键，位于左手 WASD 与 QE/QA 操作区旁，可在左侧「探测器」组改键。`,
    );

    const pauseBtn = this.mustQuery<HTMLButtonElement>('#cd-pause-btn');
    pauseBtn.textContent = this.paused ? '继续物理' : '暂停物理';
    pauseBtn.classList.toggle('active', this.paused);
  }

  private syncStaticControls(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-profile]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.profile === this.blueprint.profile);
    });
    const weaponSel = this.mustQuery<HTMLSelectElement>('#cd-weapon-select');
    weaponSel.value = this.blueprint.slots[0]?.weaponId ?? 'standard-cannon';

    const secWrap = this.mustQuery('#cd-secondary-wrap');
    const secCheck = this.mustQuery<HTMLInputElement>('#cd-secondary-check');
    const twoSlots = hasNativeTwoSlots(this.blueprint.profile);
    secWrap.classList.toggle('disabled', !twoSlots);
    secCheck.disabled = !twoSlots;
    secCheck.checked = Boolean(this.blueprint.slots[1]?.installed) && twoSlots;

    const tsSlider = this.mustQuery<HTMLInputElement>('#cd-ts-slider');
    tsSlider.value = String(this.blueprint.turretSpeedScale ?? 1);
    this.mustQuery('#cd-ts-out').textContent = `${(this.blueprint.turretSpeedScale ?? 1).toFixed(2)}×`;

    const tgSlider = this.mustQuery<HTMLInputElement>('#cd-tg-slider');
    tgSlider.value = String(this.settings.trackGauge);
    this.mustQuery('#cd-tg-out').textContent = `${this.settings.trackGauge.toFixed(2)} 格`;

    const defSel = this.mustQuery<HTMLSelectElement>('#cd-defense-select');
    const opts = [72, 162, 216];
    if (opts.includes(this.settings.targetDefense)) defSel.value = String(this.settings.targetDefense);
    else defSel.value = '162';

    const s = this.assembled.summary;
    this.mustQuery('#cd-assemble-summary').innerHTML =
      `当前单位：<b>${escapeHtml(this.blueprint.name)}</b> · 总重 ${s.totalCombatWeight.toFixed(1)}t · 极速 ${s.maxSpeed.toFixed(2)} 格/s · 车体转向 ${s.maxTurnSpeedDeg.toFixed(0)}°/s · 已装炮塔 ${s.mountedCount} 个` +
      (!this.assembled.compatible ? '<br><span style="color:var(--amber)">提示：当前组装存在超重或座圈告警，可正常试驾体验机动变化。</span>' : '');

    this.syncModeUi();
  }

  private syncAllStaticUi(): void {
    this.renderBindings();
    this.rebuildLiveKeyPills();
    this.syncStaticControls();
    this.syncLiveReadouts();
  }

  /* ───────────────────────── 事件监听 ───────────────────────── */

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('pointerdown', this.onWindowPointerDownCapture, true);
    window.addEventListener('contextmenu', this.onWindowContextMenuCapture, true);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.root.addEventListener('click', this.onRootClick);
    this.root.addEventListener('input', this.onRootInput);
    this.root.addEventListener('change', this.onRootChange);

    this.arenaCanvas.addEventListener('pointermove', this.onArenaPointerMove);
    this.arenaCanvas.addEventListener('pointerenter', this.onArenaPointerMove);
    this.arenaCanvas.addEventListener('pointerleave', this.onArenaPointerLeave);
    this.arenaCanvas.addEventListener('pointerdown', this.onArenaPointerDown);
    this.arenaCanvas.addEventListener('wheel', this.onArenaWheel, { passive: false });
    this.arenaCanvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    this.arenaCanvas.addEventListener('auxclick', (ev) => ev.preventDefault());
  }

  private isBoundAnywhere(code: string): boolean {
    return ACTION_IDS.some((id) => this.settings.bindings[id] === code);
  }

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (this.capturingMouseFire) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.repeat) return;
      if (ev.code === 'Escape') {
        this.capturingMouseFire = false;
        this.renderBindings();
        this.setBindMessage('已取消本次改键', 'info');
      }
      return;
    }

    if (this.capturingAction !== null) {
      ev.preventDefault();
      ev.stopPropagation();
      this.lastPressedCode = ev.code;
      if (ev.repeat) return;
      this.pressedCodes.clear();
      const action = this.capturingAction;
      if (ev.code === 'Escape') {
        this.capturingAction = null;
        this.renderBindings();
        this.setBindMessage('已取消本次改键', 'info');
        return;
      }
      if (ev.code === 'Backspace' || ev.code === 'Delete') {
        this.applyRebind(action, '');
        return;
      }
      if (!ev.code) {
        this.setBindMessage('未能识别该按键的物理 code，请换一个键试试', 'warn');
        return;
      }
      this.applyRebind(action, ev.code);
      return;
    }

    if (isEditableTarget(ev.target)) {
      // 在文本框/下拉框输入时不驱动坦克
      this.pressedCodes.clear();
      return;
    }

    this.pressedCodes.add(ev.code);
    if (!ev.repeat) {
      this.lastPressedCode = ev.code;
      this.renderKeyboardMonitorText();
    }
    if (this.isBoundAnywhere(ev.code) || GAME_RESERVED_CODES.has(ev.code)) {
      ev.preventDefault();
    }
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    this.pressedCodes.delete(ev.code);
    if (!isEditableTarget(ev.target)) {
      if (this.isBoundAnywhere(ev.code) || GAME_RESERVED_CODES.has(ev.code)) ev.preventDefault();
      if (ev.code === this.lastPressedCode) this.renderKeyboardMonitorText();
    }
  };

  private readonly onWindowBlur = (): void => {
    this.pressedCodes.clear();
    this.mouseFireHeld = false;
    this.pointerInside = false;
    if (this.capturingAction !== null || this.capturingMouseFire) {
      this.capturingAction = null;
      this.capturingMouseFire = false;
      this.renderBindings();
      this.setBindMessage('窗口失去焦点，已自动取消改键状态', 'info');
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      this.pressedCodes.clear();
      this.mouseFireHeld = false;
    }
  };

  /** 鼠标开火键改键捕获：进入改键状态后，下一次按下的鼠标键即为新的开火键 */
  private readonly onWindowPointerDownCapture = (ev: PointerEvent): void => {
    if (!this.capturingMouseFire) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.suppressContextMenuUntil = performance.now() + 600;
    if (!isMouseFireButton(ev.button)) {
      this.setBindMessage('仅支持鼠标左键 / 中键 / 右键，请重新按下或按 Esc 取消', 'warn');
      return;
    }
    this.applyMouseFireButton(ev.button);
  };

  /** 捕获鼠标右键作为开火键时，抑制随后弹出的浏览器右键菜单 */
  private readonly onWindowContextMenuCapture = (ev: MouseEvent): void => {
    if (this.capturingMouseFire || performance.now() < this.suppressContextMenuUntil) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  private readonly onWindowPointerUp = (ev: PointerEvent): void => {
    if (ev.button === this.settings.mouseFireButton || ev.buttons === 0) this.mouseFireHeld = false;
  };

  private readonly onArenaPointerMove = (ev: PointerEvent): void => {
    const rect = this.arenaCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.pointerNormX = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    this.pointerNormY = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
    this.pointerInside = true;
    this.updateMouseWorldFromPointer();
  };

  private readonly onArenaPointerLeave = (): void => {
    this.pointerInside = false;
    this.mouseFireHeld = false;
  };

  private readonly onArenaPointerDown = (ev: PointerEvent): void => {
    this.onArenaPointerMove(ev);
    if (this.settings.turretMode === 'mouse' && ev.button === this.settings.mouseFireButton) {
      this.mouseFireHeld = true;
    }
    ev.preventDefault();
    this.arenaCanvas.focus({ preventScroll: true });
  };

  /** 鼠标滚轮缩放地图：只响应指针在场地内滚动，阻止页面跟随滚动 */
  private readonly onArenaWheel = (ev: WheelEvent): void => {
    if (this.capturingMouseFire) return;
    ev.preventDefault();
    const rect = this.arenaCanvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.pointerNormX = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      this.pointerNormY = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      this.pointerInside = true;
    }
    const unit = ev.deltaMode === 1 ? 34 : ev.deltaMode === 2 ? 300 : 1;
    const changed = applyArenaWheel(this.camera, ev.deltaY * unit, ARENA_CAMERA_CONFIG);
    if (changed) {
      this.updateMouseWorldFromPointer();
      this.syncZoomBadge();
    }
  };

  private readonly onRootClick = (ev: MouseEvent): void => {
    const target = ev.target as HTMLElement;
    const clickButton = (sel: string): HTMLButtonElement | null => target.closest<HTMLButtonElement>(sel);

    const bindBtn = clickButton('[data-bind-action]');
    if (bindBtn) {
      const id = bindBtn.dataset.bindAction as ActionId;
      if (ACTION_IDS.includes(id)) this.startCapture(id);
      return;
    }

    const bindMouseBtn = clickButton('[data-bind-mouse-fire]');
    if (bindMouseBtn) {
      bindMouseBtn.blur();
      this.startMouseFireCapture();
      return;
    }

    const resetMouseBtn = clickButton('[data-reset-mouse-fire]');
    if (resetMouseBtn) {
      resetMouseBtn.blur();
      this.resetMouseFireButton();
      return;
    }

    const resetOne = clickButton('[data-reset-bind]');
    if (resetOne) {
      const id = resetOne.dataset.resetBind as ActionId;
      const def = createDefaultKeyBindings()[id];
      resetOne.blur();
      if (def !== undefined) {
        const result = rebindKey(this.settings.bindings, id, def, {
          migrateLegacyArrowBindings: false,
        });
        if (result.changed) {
          this.pushBindHistory();
          this.settings.bindings = result.bindings;
          this.capturingAction = null;
          this.capturingMouseFire = false;
          this.saveSettings();
          this.rebuildLiveKeyPills();
        }
        this.renderBindings();
        this.setBindMessage(result.message, result.changed ? 'ok' : 'info');
      }
      return;
    }

    const resetGroup = clickButton('[data-reset-group]');
    if (resetGroup) {
      resetGroup.blur();
      this.resetGroupBindings(resetGroup.dataset.resetGroup ?? '');
      return;
    }

    const comboBtn = clickButton('[data-enable-combo]');
    if (comboBtn) {
      const hull = comboBtn.dataset.enableCombo;
      comboBtn.blur();
      if (isHullControlMode(hull)) {
        this.setHullMode(hull);
        this.setTurretMode('keys');
      }
      return;
    }

    const hullBtn = clickButton('[data-hull-mode], [data-enable-hull]');
    if (hullBtn) {
      const mode = hullBtn.dataset.hullMode ?? hullBtn.dataset.enableHull;
      hullBtn.blur();
      if (isHullControlMode(mode)) this.setHullMode(mode);
      return;
    }

    const turretBtn = clickButton('[data-turret-mode], [data-enable-turret]');
    if (turretBtn) {
      const mode = turretBtn.dataset.turretMode ?? turretBtn.dataset.enableTurret;
      turretBtn.blur();
      if (isTurretControlMode(mode)) this.setTurretMode(mode);
      return;
    }

    const profileBtn = clickButton('[data-profile]');
    if (profileBtn) {
      profileBtn.blur();
      const p = profileBtn.dataset.profile as ProfileId;
      this.settings.profile = p;
      this.blueprint = createPresetBlueprint(this.settings);
      this.resetVehicle();
      this.rebuildAssembled();
      return;
    }

    const timeBtn = clickButton('[data-time-scale]');
    if (timeBtn) {
      timeBtn.blur();
      this.settings.timeScale = Number(timeBtn.dataset.timeScale) || 1;
      this.saveSettings();
      this.syncModeUi();
      return;
    }

    const actionBtn = clickButton('[data-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.action;
    actionBtn.blur();

    switch (action) {
      case 'undo-bind': {
        const prev = this.bindHistory.pop();
        if (prev) {
          this.settings.bindings = { ...prev.bindings };
          this.settings.mouseFireButton = prev.mouseFireButton;
          this.capturingAction = null;
          this.capturingMouseFire = false;
          this.mouseFireHeld = false;
          this.saveSettings();
          this.rebuildLiveKeyPills();
          this.renderBindings();
          this.setBindMessage('已撤销上一次按键修改', 'ok');
        }
        break;
      }
      case 'reset-bindings': {
        this.pushBindHistory();
        this.settings.bindings = createDefaultKeyBindings();
        this.settings.mouseFireButton = 0;
        this.capturingAction = null;
        this.capturingMouseFire = false;
        this.mouseFireHeld = false;
        this.saveSettings();
        this.rebuildLiveKeyPills();
        this.renderBindings();
        this.setBindMessage('所有按键已恢复出厂默认', 'ok');
        break;
      }
      case 'toggle-pause': {
        this.paused = !this.paused;
        this.pressedCodes.clear();
        this.mouseFireHeld = false;
        this.syncModeUi();
        break;
      }
      case 'reset-camera': {
        requestArenaOverview(this.camera, ARENA_CAMERA_CONFIG);
        this.updateMouseWorldFromPointer();
        this.syncZoomBadge();
        break;
      }
      case 'reset-vehicle': {
        this.resetVehicle();
        break;
      }
      case 'align-turret': {
        for (const ts of this.sim.turrets) {
          ts.angle = this.sim.hullAngle;
          ts.omega = 0;
          ts.lastTargetAngle = undefined;
          ts.targetRate = 0;
        }
        break;
      }
      case 'clear-trails': {
        this.trails = [];
        this.shells = [];
        this.shellsMeta = [];
        break;
      }
      case 'load-playground-draft': {
        this.loadPlaygroundDraft();
        break;
      }
      case 'export-bindings': {
        const area = this.mustQuery<HTMLTextAreaElement>('#cd-bind-json');
        area.value = serializeKeyBindings(this.settings.bindings, this.settings.mouseFireButton);
        this.setBindMessage('已把当前按键配置导出到下方文本框，可复制保存', 'ok');
        break;
      }
      case 'import-bindings': {
        this.importBindingsFromText();
        break;
      }
      default:
        break;
    }
  };

  private readonly onRootInput = (ev: Event): void => {
    const el = (ev.target as HTMLElement).closest<HTMLInputElement>('[data-cd-slider]');
    if (!el) return;
    const key = el.dataset.cdSlider;
    const val = Number(el.value);
    if (key === 'trackGauge' && Number.isFinite(val)) {
      this.settings.trackGauge = clamp(val, 0.8, 3);
      this.mustQuery('#cd-tg-out').textContent = `${this.settings.trackGauge.toFixed(2)} 格`;
      this.saveSettings();
    } else if (key === 'turretSpeedScale' && Number.isFinite(val)) {
      this.blueprint.turretSpeedScale = clamp(val, 0.1, 3);
      this.rebuildAssembled();
    }
  };

  private readonly onRootChange = (ev: Event): void => {
    const el = ev.target as HTMLElement;
    if (el.id === 'cd-weapon-select') {
      const w = (el as HTMLSelectElement).value as WeaponKind;
      if (WEAPON_ORDER.includes(w)) {
        this.settings.primaryWeapon = w;
        this.blueprint.slots[0] = createSlotAssembly(w);
        this.rebuildAssembled();
      }
      (el as HTMLSelectElement).blur();
    } else if (el.id === 'cd-secondary-check') {
      const checked = (el as HTMLInputElement).checked;
      this.settings.secondaryEnabled = checked;
      if (hasNativeTwoSlots(this.blueprint.profile)) {
        if (!this.blueprint.slots[1]) this.blueprint.slots[1] = createSlotAssembly('machine-gun');
        this.blueprint.slots[1].installed = checked;
        if (checked && this.blueprint.slots[1].weaponId === null) this.blueprint.slots[1].weaponId = 'machine-gun';
      }
      this.rebuildAssembled();
    } else if (el.id === 'cd-defense-select') {
      this.settings.targetDefense = Number((el as HTMLSelectElement).value) || 162;
      this.saveSettings();
    }
  };

  private importBindingsFromText(): void {
    const area = this.mustQuery<HTMLTextAreaElement>('#cd-bind-json');
    const rawText = area.value.trim();
    if (!rawText) {
      this.setBindMessage('文本框为空，请先粘贴按键 JSON 或点击「导出到文本框」', 'warn');
      return;
    }
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('JSON 不是对象');
      const profile = parseKeyBindingProfile(rawText);
      this.pushBindHistory();
      this.settings.bindings = profile.bindings;
      this.settings.mouseFireButton = profile.mouseFireButton;
      // 导入后按顺序消解当前模式冲突
      this.dedupeActiveBindings();
      this.capturingAction = null;
      this.capturingMouseFire = false;
      this.mouseFireHeld = false;
      this.saveSettings();
      this.rebuildLiveKeyPills();
      this.renderBindings();
      this.setBindMessage('按键配置导入成功（已自动消解当前模式下的重复键）', 'ok');
    } catch (err) {
      this.setBindMessage(`导入失败：${err instanceof Error ? err.message : String(err)}，请检查 JSON 格式`, 'warn');
    }
  }

  private loadPlaygroundDraft(): void {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(PLAYGROUND_DRAFT_KEY);
    } catch {
      raw = null;
    }
    const session = parseLocalSession(raw);
    if (!session) {
      this.setBindMessage('未找到自由组装页的本地草稿（请先在「自由组装与操控调试」页调整并保存一次）', 'warn');
      return;
    }
    try {
      this.blueprint = parseUnitBlueprint(JSON.parse(JSON.stringify(session.blueprint)));
      this.blueprint = normalizeUnitBlueprint(this.blueprint);
      this.blueprint.name = `${session.blueprint.name}（导入）`;
      this.settings.profile = this.blueprint.profile;
      this.settings.primaryWeapon = this.blueprint.slots[0]?.weaponId ?? 'machine-gun';
      this.settings.secondaryEnabled = Boolean(this.blueprint.slots[1]?.installed);
      this.settings.turretSpeedScale = this.blueprint.turretSpeedScale ?? 1;
      this.resetVehicle();
      this.rebuildAssembled();
      this.setBindMessage(`已载入自由组装页草稿「${session.blueprint.name}」，可立即试驾`, 'ok');
    } catch (err) {
      this.setBindMessage(`草稿读取失败：${err instanceof Error ? err.message : String(err)}`, 'warn');
    }
  }

  /* ───────────────────────── 仿真与弹道 ───────────────────────── */

  private initTargets(): void {
    const homes = [
      { x: 14.5, y: 9 },
      { x: 23.2, y: 4.2 },
      { x: 23.2, y: 13.8 },
    ];
    this.targets = homes.map((h, i) => ({
      id: i,
      homeX: h.x,
      homeY: h.y,
      x: h.x,
      y: h.y,
      hp: 1000,
      maxHp: 1000,
      respawnAt: 0,
    }));
  }

  private resetVehicle(): void {
    this.sim = createVehicleSimState(SPAWN.x, SPAWN.y, this.turretDyn.map((t) => t.index));
    this.shells = [];
    this.shellsMeta = [];
    this.sparks = [];
    this.floats = [];
    this.trails = [];
    this.mouseFireHeld = false;
    resetArenaCamera(this.camera, ARENA_W, ARENA_H);
    this.cameraActivity = false;
    this.updateMouseWorldFromPointer();
    this.syncZoomBadge();
    this.stats = { shots: 0, contacts: 0, wallHits: 0, kills: 0, totalDamage: 0 };
    this.initTargets();
    for (const w of this.weaponSims) {
      const slot = this.assembled.slots.find((s) => s.index === w.slotIndex);
      const mag = slot?.firepower?.weapon.magazineSize ?? 0;
      w.ammo = mag;
      w.cooldown = 0;
      w.reloadLeft = 0;
      w.recoil = 0;
    }
    this.syncLiveReadouts();
  }

  private hullLengthGrids(): number {
    const p = this.blueprint.profile;
    if (p === 'heavy-tank') return 3.15;
    if (p === 'medium-tank') return 2.85;
    if (p === 'light-tank') return 2.55;
    return 2.4;
  }

  /** 车体宽度（格）：与 renderDebugCanvas 绘制车体时的宽度口径保持一致 */
  private hullWidthGrids(): number {
    const gaugePx = this.settings.trackGauge * CELL;
    const trackThick = clamp(gaugePx * 0.24, 12, 22);
    const bodyHalfW = Math.max(13, gaugePx / 2 - trackThick * 0.12);
    return (bodyHalfW * 2) / CELL;
  }

  /** 全部炮塔共用的转动平台（车体局部坐标：中心与半径，格） */
  private platformLocal(): { x: number; y: number; radius: number } {
    const lenG = this.hullLengthGrids();
    const widG = this.hullWidthGrids();
    return getTurretPlatformPlacement(getChassisSlotCount(this.blueprint.profile), lenG, widG);
  }

  /** 平台相对车体的转角（rad）：全部炮塔共用这一块转动平台 */
  private platformRelAngle(): number {
    const platformAngle = this.sim.turrets[0]?.angle ?? this.sim.hullAngle;
    return wrapAngle(platformAngle - this.sim.hullAngle);
  }

  /** 炮塔安装座在车体局部坐标中的当前位置（固定在共用平台上，随平台转角绕平台中心公转） */
  private turretLocalOffset(slotIndex: number): [number, number] {
    const lenG = this.hullLengthGrids();
    const widG = this.hullWidthGrids();
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const p = getRotatedTurretSlotPlacement(slotIndex, nativeCount, lenG, widG, this.platformRelAngle());
    return [p.x, p.y];
  }

  private turretWorldPos(slotIndex: number): { x: number; y: number } {
    const [lx, ly] = this.turretLocalOffset(slotIndex);
    const c = Math.cos(this.sim.hullAngle);
    const s = Math.sin(this.sim.hullAngle);
    return { x: this.sim.x + lx * c - ly * s, y: this.sim.y + lx * s + ly * c };
  }

  private muzzleLengthG(slotIndex: number): number {
    const slot = this.assembled.slots.find((s) => s.index === slotIndex);
    const w = slot?.firepower?.weapon;
    return w ? 0.95 + 0.15 * Math.min(w.mass, 6) : 0.9;
  }

  private hullRadius(): number {
    return 0.78;
  }

  private currentMouseAim(): { x: number; y: number } | null {
    return this.settings.turretMode === 'mouse' && this.pointerInside
      ? { x: this.mouseGridX, y: this.mouseGridY }
      : null;
  }

  private stepSimulation(simDt: number): void {
    if (simDt <= 0) return;
    this.simTime += simDt;

    const pressed = this.pressedCodes;
    const chassisIntent = resolveChassisIntent(pressed, this.settings.bindings, this.settings.hullMode);
    const turretKeyTurn = resolveTurretKeyTurn(pressed, this.settings.bindings, this.settings.hullMode);

    stepVehicle(this.sim, {
      dt: simDt,
      hullMode: this.settings.hullMode,
      turretMode: this.settings.turretMode,
      hull: this.hullDyn,
      turretSlots: this.turretDyn,
      // 全部炮塔共用的转动平台：所有炮塔固定在同一平台上，共用一个平台转角
      platform: this.platformDyn,
      trackGauge: this.settings.trackGauge,
      chassisIntent,
      turretKeyTurn,
      mouseAim: this.currentMouseAim(),
      // 全部炮塔共用一块转动平台：瞄准基准取首个已装炮塔的安装座（随平台一起公转）
      turretPivot: (slotIndex) => this.turretWorldPos(slotIndex),
      bounds: INTERIOR_BOUNDS,
      obstacles: INTERIOR_WALLS,
      hullRadius: this.hullRadius(),
    });

    this.trackPhaseL += this.sim.leftTrackV * CELL * simDt;
    this.trackPhaseR += this.sim.rightTrackV * CELL * simDt;
    this.recordTrail(simDt);
    this.stepCombat(simDt);

    for (const t of this.targets) {
      if (t.hp <= 0 && this.simTime >= t.respawnAt) {
        t.hp = t.maxHp;
        t.x = t.homeX;
        t.y = t.homeY;
      }
    }
    for (const f of this.floats) f.age += simDt;
    this.floats = this.floats.filter((f) => f.age < f.life);
    for (const sp of this.sparks) sp.age += simDt;
    this.sparks = this.sparks.filter((sp) => sp.age < sp.life);
  }

  private recordTrail(simDt: number): void {
    const g = this.settings.trackGauge / 2;
    const a = this.sim.hullAngle;
    // 局部 (0, -g) 左履带 -> 世界偏移 (+g sin a, -g cos a)；局部 (0, +g) 右履带 -> (-g sin a, +g cos a)
    const lx = this.sim.x + g * Math.sin(a);
    const ly = this.sim.y - g * Math.cos(a);
    const rx = this.sim.x - g * Math.sin(a);
    const ry = this.sim.y + g * Math.cos(a);

    for (const p of this.trails) p.age += simDt;
    this.trails = this.trails.filter((p) => p.age < TRAIL_MAX_AGE);
    const last = this.trails[this.trails.length - 1];
    if (!last || Math.hypot(last.lx - lx, last.ly - ly) > 0.035 || Math.hypot(last.rx - rx, last.ry - ry) > 0.035) {
      this.trails.push({ lx, ly, rx, ry, age: 0 });
      if (this.trails.length > 600) this.trails.shift();
    }
  }

  private stepCombat(dt: number): void {
    const fireHeld = resolveFireHeld(
      this.settings.turretMode,
      this.pressedCodes,
      this.settings.bindings,
      this.mouseFireHeld,
    );

    for (const ws of this.weaponSims) {
      const slot = this.assembled.slots.find((s) => s.index === ws.slotIndex);
      const fp = slot?.firepower;
      if (!slot || !slot.installed || !fp) continue;
      const w = fp.weapon;
      const ts = this.sim.turrets.find((t) => t.slotIndex === ws.slotIndex);
      if (!ts) continue;

      if (ws.recoil > 0) ws.recoil = Math.max(0, ws.recoil - dt * 6);
      if (ws.reloadLeft > 0) {
        ws.reloadLeft -= dt;
        if (ws.reloadLeft <= 0) {
          ws.reloadLeft = 0;
          ws.ammo = w.magazineSize;
          ws.cooldown = 0;
        }
      } else if (ws.cooldown > 0) {
        ws.cooldown = Math.max(0, ws.cooldown - dt);
      }

      if (fireHeld && ws.reloadLeft <= 0 && ws.cooldown <= 0 && ws.ammo > 0) {
        const pos = this.turretWorldPos(ws.slotIndex);
        const barrelG = this.muzzleLengthG(ws.slotIndex);
        const spread = (Math.random() * 2 - 1) * degToRad(w.spreadDeg);
        const angle = ts.angle + spread;
        const mx = pos.x + Math.cos(ts.angle) * barrelG;
        const my = pos.y + Math.sin(ts.angle) * barrelG;
        const v0 = w.muzzleVelocity;

        this.shells.push({
          x: mx,
          y: my,
          vx: Math.cos(angle) * v0,
          vy: Math.sin(angle) * v0,
          color: weaponAccentColor(w.id),
        });
        this.shellsMeta.push({
          traveled: 0,
          maxDistance: maxFlightDistance(w),
          slotIndex: ws.slotIndex,
        });
        this.stats.shots += 1;
        ws.ammo -= 1;
        ws.recoil = 1;
        if (ws.ammo <= 0) ws.reloadLeft = w.reloadTime;
        else ws.cooldown = w.fireInterval;

        this.sparks.push({ x: mx, y: my, age: 0, life: 0.09, color: '#fef08a', size: 5 });
      }
    }

    // 弹丸严格直线匀速：逐帧线段求最早碰撞（墙或靶甲），碰撞后立即销毁，绝无反弹
    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const sh = this.shells[i]!;
      const meta = this.shellsMeta[i]!;
      const nx = sh.x + sh.vx * dt;
      const ny = sh.y + sh.vy * dt;
      const segLen = Math.hypot(nx - sh.x, ny - sh.y);

      let bestT = 1;
      let hitWall = false;
      let hitTarget: TargetDummy | null = null;

      for (const w of ALL_WALLS) {
        const t = segmentRectT(sh.x, sh.y, nx, ny, w);
        if (t !== null && t <= bestT) {
          bestT = t;
          hitWall = true;
          hitTarget = null;
        }
      }

      if (!hitWall) {
        for (const target of this.targets) {
          if (target.hp <= 0) continue;
          const t = segmentCircleT(sh.x, sh.y, nx, ny, target.x, target.y, 0.85);
          if (t !== null && t <= bestT) {
            bestT = t;
            hitTarget = target;
          }
        }
      }

      if (hitWall) {
        this.stats.wallHits += 1;
        this.sparks.push({
          x: sh.x + (nx - sh.x) * bestT,
          y: sh.y + (ny - sh.y) * bestT,
          age: 0,
          life: 0.2,
          color: '#94a3b8',
          size: 4.5,
        });
        this.removeShellAt(i);
        continue;
      }

      if (hitTarget) {
        const hx = sh.x + (nx - sh.x) * bestT;
        const hy = sh.y + (ny - sh.y) * bestT;
        const distAtHit = meta.traveled + bestT * segLen;
        const res = this.assembled.evaluateSlotFire(meta.slotIndex, this.settings.targetDefense, distAtHit);
        if (res && res.active) {
          this.stats.contacts += 1;
          if (res.damage > 0) {
            hitTarget.hp = Math.max(0, hitTarget.hp - res.damage);
            this.stats.totalDamage += res.damage;
            this.floats.push({
              x: hx,
              y: hy - 0.3,
              text: `-${Math.round(res.damage)}`,
              color: res.penetrated ? '#34d399' : '#fbbf24',
              age: 0,
              life: 0.85,
              big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.22, color: sh.color, size: 7 });
          } else {
            this.floats.push({
              x: hx,
              y: hy - 0.3,
              text: '未击穿',
              color: '#94a3b8',
              age: 0,
              life: 0.75,
              big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.18, color: '#cbd5e1', size: 4 });
          }
          if (hitTarget.hp <= 0) {
            hitTarget.respawnAt = this.simTime + 2.5;
            this.stats.kills += 1;
            this.floats.push({
              x: hitTarget.x,
              y: hitTarget.y - 1,
              text: '击毁!',
              color: '#fb7185',
              age: 0,
              life: 1.2,
              big: true,
            });
          }
        }
        this.removeShellAt(i);
        continue;
      }

      sh.x = nx;
      sh.y = ny;
      meta.traveled += segLen;
      if (meta.traveled >= meta.maxDistance) this.removeShellAt(i);
    }
  }

  private removeShellAt(index: number): void {
    this.shells.splice(index, 1);
    this.shellsMeta.splice(index, 1);
  }

  /* ───────────────────────── 主循环与读数 ───────────────────────── */

  private readonly tick = (now: number): void => {
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(rawDt, 0, 0.05);
    if (rawDt > 1e-4) this.fps = this.fps * 0.92 + (1 / rawDt) * 0.08;

    if (!this.paused) this.stepSimulation(dt * this.settings.timeScale);
    this.stepCamera(dt);
    this.renderAllCanvases();
    this.syncFrameInputIndicators();

    this.uiAccum += dt;
    if (this.uiAccum >= 0.08) {
      this.uiAccum = 0;
      this.syncLiveReadouts();
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  /** 把鼠标在画布内的归一化位置按当前相机视野反算成世界格坐标（缩放/跟随中准星始终贴在光标下） */
  private updateMouseWorldFromPointer(): void {
    const view = cameraViewport(this.camera, ARENA_W, ARENA_H);
    this.mouseGridX = clamp((view.left + this.pointerNormX * view.width) / CELL, 0, WORLD_W);
    this.mouseGridY = clamp((view.top + this.pointerNormY * view.height) / CELL, 0, WORLD_H);
  }

  /** 坦克是否正在行动 / 转炮 / 开火 / 有当前方案按键按住（用于决定何时允许自动回全图） */
  private isArenaCameraActive(): boolean {
    const s = this.sim;
    if (Math.abs(s.hullV) > 0.05 || Math.abs(s.hullOmega) > 0.04) return true;
    if (Math.abs(s.leftTrackV) > 0.06 || Math.abs(s.rightTrackV) > 0.06) return true;
    if (s.turrets.some((t) => Math.abs(t.omega) > 0.04)) return true;
    if (this.mouseFireHeld) return true;
    const b = this.settings.bindings;
    for (const id of this.liveInputActions()) {
      if (isActionPressed(this.pressedCodes, b[id])) return true;
    }
    if (this.weaponSims.some((w) => w.recoil > 0.06)) return true;
    return false;
  }

  private stepCamera(dt: number): void {
    this.cameraActivity = this.isArenaCameraActive();
    updateArenaCamera(this.camera, dt, {
      worldW: ARENA_W,
      worldH: ARENA_H,
      focusX: this.sim.x * CELL,
      focusY: this.sim.y * CELL,
      active: this.cameraActivity,
      config: ARENA_CAMERA_CONFIG,
    });
    this.updateMouseWorldFromPointer();
    this.syncZoomBadge();
  }

  private syncZoomBadge(): void {
    const el = this.root.querySelector<HTMLButtonElement>('#cd-zoom-badge');
    if (!el) return;
    const cam = this.camera;
    const minZoom = ARENA_CAMERA_CONFIG.minZoom;
    const zoom = cam.zoom;
    let text: string;
    if (cam.autoReturning) {
      text = `自动回全图 · ${zoom.toFixed(1)}×`;
    } else if (zoom <= minZoom + 0.005) {
      text = '全图 1.0×';
    } else if (cam.targetZoom <= minZoom + 0.005) {
      text = `回到全图 · ${zoom.toFixed(1)}×`;
    } else if (!this.cameraActivity && cam.wheelHold <= 0) {
      const remain = Math.max(0, ARENA_CAMERA_CONFIG.autoReturnDelay - cam.idleTime);
      text = `跟随 ${zoom.toFixed(1)}× · ${remain.toFixed(1)}s 后回全图`;
    } else {
      text = `跟随 ${zoom.toFixed(1)}×`;
    }
    if (text !== this.lastZoomBadgeText) {
      this.lastZoomBadgeText = text;
      el.textContent = text;
    }
    const returning = cam.autoReturning || (cam.targetZoom <= minZoom + 0.005 && zoom > minZoom + 0.005);
    el.classList.toggle('active', zoom > minZoom + 0.005);
    el.classList.toggle('returning', returning);
    el.setAttribute('aria-label', `${text}，点击回到全图视野`);
  }

  private syncFrameInputIndicators(): void {
    const hm = this.settings.hullMode;
    const tm = this.settings.turretMode;
    const b = this.settings.bindings;
    const liveActions = new Set<ActionId>(this.liveInputActions());
    for (const item of this.bindKeyButtons) {
      const down =
        liveActions.has(item.action) &&
        !this.capturingAction &&
        !this.capturingMouseFire &&
        isActionPressed(this.pressedCodes, b[item.action]);
      item.el.classList.toggle('is-down', down);
    }
    for (const item of this.livePills) {
      const down = isActionPressed(this.pressedCodes, b[item.action]);
      item.el.classList.toggle('is-down', down);
    }
    this.root.querySelector('[data-pill-mouse-aim]')?.classList.toggle(
      'is-down',
      tm === 'mouse' && this.pointerInside,
    );
    this.root.querySelector('[data-pill-mouse-fire]')?.classList.toggle(
      'is-down',
      tm === 'mouse' && this.mouseFireHeld,
    );

    const activeCodes = new Set<string>();
    const turretCodes = new Set<string>();
    const hullIds: readonly ActionId[] = hm === 'wasd' ? WASD_ACTIONS : TRACK_ACTIONS;
    for (const id of hullIds) {
      const c = b[id];
      if (c) activeCodes.add(c);
    }
    if (tm === 'keys') {
      for (const id of turretActionsForHull(hm)) {
        const c = b[id];
        if (c) {
          activeCodes.add(c);
          turretCodes.add(c);
        }
      }
      if (b.fire) activeCodes.add(b.fire);
    }
    const detectorCode = b.detector;
    if (detectorCode) activeCodes.add(detectorCode);
    for (const item of this.vkeyEls) {
      item.el.classList.toggle('phys-down', this.pressedCodes.has(item.code));
      item.el.classList.toggle('bound-key', activeCodes.has(item.code));
      item.el.classList.toggle('turret-bound-key', turretCodes.has(item.code));
      item.el.classList.toggle('detector-bound-key', detectorCode !== '' && item.code === detectorCode);
    }

    const sig = Array.from(this.pressedCodes).sort().join(',');
    if (sig !== this.lastPressedSignature) {
      this.lastPressedSignature = sig;
      this.renderKeyboardMonitorText();
    }

    const [tl, tr] = turretActionsForHull(hm);
    const hullLabel = hm === 'wasd' ? '底盘1 WSAD' : '底盘2 WESD履带';
    const turretLabel =
      tm === 'mouse'
        ? `炮台1 鼠标 · ${formatMouseButton(this.settings.mouseFireButton)}开火`
        : `炮台2 双键(${formatKeyCode(b[tl])}/${formatKeyCode(b[tr])}) · ${formatKeyCode(b.fire)}开火`;
    const badge = this.mustQuery('#cd-canvas-badge');
    badge.textContent = `${hullLabel} · ${turretLabel}${
      this.paused ? ' · 已暂停' : this.settings.timeScale !== 1 ? ` · ${this.settings.timeScale}× 慢放` : ''
    }`;
  }

  private renderKeyboardMonitorText(): void {
    const codes = Array.from(this.pressedCodes).sort();
    this.mustQuery('#cd-pressed-codes').textContent = codes.length
      ? `按下物理键：${codes.map((c) => `${c}(${formatKeyCode(c)})`).join(' + ')}`
      : '按下物理键：无';
    this.mustQuery('#cd-last-key').textContent = this.lastPressedCode
      ? `最近按下：${formatKeyCode(this.lastPressedCode)}（code: ${this.lastPressedCode}）${this.pressedCodes.has(this.lastPressedCode) ? ' · 按住中' : ' · 已松开'}`
      : '最近按下：--';
  }

  private syncLiveReadouts(): void {
    const s = this.assembled.summary;
    const primarySlot = this.assembled.slots.find((sl) => sl.installed) ?? null;
    const primaryTs = primarySlot
      ? this.sim.turrets.find((t) => t.slotIndex === primarySlot.index) ?? null
      : null;

    const turretWorldDeg = primaryTs ? radToDeg(wrapAngle(primaryTs.angle)) : 0;
    const turretRelDeg = primaryTs ? radToDeg(angleDifference(primaryTs.angle, this.sim.hullAngle)) : 0;
    const turretOmegaDeg = primaryTs ? radToDeg(primaryTs.omega) : 0;
    const turretMaxDeg = primarySlot ? primarySlot.maxTurnSpeedDeg : 0;

    let aimCardValue = '--';
    let aimCardSub = '';
    if (this.settings.turretMode === 'mouse') {
      const aim = this.currentMouseAim();
      if (!aim || !primaryTs || !primarySlot) {
        aimCardValue = '保持炮向';
        aimCardSub = '鼠标移入场地后自动追踪';
      } else {
        const pos = this.turretWorldPos(primarySlot.index);
        const targetA = Math.atan2(aim.y - pos.y, aim.x - pos.x);
        const errDeg = radToDeg(angleDifference(targetA, primaryTs.angle));
        aimCardValue = `${errDeg >= 0 ? '+' : ''}${errDeg.toFixed(1)}°`;
        aimCardSub = Math.abs(errDeg) < 1 ? '误差 < 1°，已锁定光标方向' : '炮塔正按方向机转速趋近目标';
      }
    } else {
      const turn = resolveTurretKeyTurn(this.pressedCodes, this.settings.bindings, this.settings.hullMode);
      const [tl, tr] = turretActionsForHull(this.settings.hullMode);
      aimCardValue = turn > 0 ? '右转转动 →' : turn < 0 ? '← 左转转动' : '待命 / 制动';
      aimCardSub = `按 ${formatKeyCode(this.settings.bindings[tl])} 左转 · ${formatKeyCode(this.settings.bindings[tr])} 右转 · ${formatKeyCode(this.settings.bindings.fire)} 开火`;
    }

    this.mustQuery('#cd-metrics').innerHTML = `
      ${this.metricCard('车体线速度', `${this.sim.hullV.toFixed(2)} <small>格/s</small>`, `极限 ${s.maxSpeed.toFixed(2)} · 倒车 -${(s.maxSpeed * 0.65).toFixed(2)} · 里程 ${this.sim.distanceTraveled.toFixed(1)}格`)}
      ${this.metricCard('车体转向 / 航向', `${radToDeg(this.sim.hullOmega).toFixed(1)} <small>°/s</small>`, `航向角 ${radToDeg(wrapAngle(this.sim.hullAngle)).toFixed(1)}° · 转向上限 ${s.maxTurnSpeedDeg.toFixed(0)}°/s`)}
      ${this.metricCard('左右履带速度', `L ${this.sim.leftTrackV.toFixed(2)} / R ${this.sim.rightTrackV.toFixed(2)}`, `正=前转 负=后转 · 履带距 ${this.settings.trackGauge.toFixed(2)} 格`)}
      ${this.metricCard('炮塔角度（世界/相对）', `${turretWorldDeg.toFixed(0)}° <small>/</small> ${turretRelDeg >= 0 ? '+' : ''}${turretRelDeg.toFixed(0)}°`, `炮塔角速度 ${turretOmegaDeg.toFixed(1)}°/s · 上限 ${turretMaxDeg.toFixed(0)}°/s`)}
      ${this.metricCard('炮塔跟踪状态', aimCardValue, aimCardSub)}
      ${this.metricCard('靶场统计', `发射 ${this.stats.shots} · 命中 ${this.stats.contacts}`, `撞墙销毁 ${this.stats.wallHits}（反弹 0） · 击毁 ${this.stats.kills} · ${this.fps.toFixed(0)} FPS`)}
    `;

    this.mustQuery('#cd-angle-readout').innerHTML = `
      <span>车体 <b style="color:#38bdf8">${radToDeg(wrapAngle(this.sim.hullAngle)).toFixed(1)}°</b></span>
      <span>炮塔世界 <b style="color:#fbbf24">${turretWorldDeg.toFixed(1)}°</b></span>
      <span>相对 <b>${turretRelDeg >= 0 ? '+' : ''}${turretRelDeg.toFixed(1)}°</b></span>
    `;

    const statusRows = this.assembled.slots
      .filter((sl) => sl.installed && sl.firepower)
      .map((sl) => {
        const w = sl.firepower!.weapon;
        const ws = this.weaponSims.find((x) => x.slotIndex === sl.index);
        const reloading = ws ? ws.reloadLeft > 0 : false;
        const stateText = reloading
          ? `装填 ${(ws?.reloadLeft ?? 0).toFixed(2)}s`
          : w.magazineSize > 1
            ? `弹药 ${ws?.ammo ?? 0}/${w.magazineSize}`
            : ws && ws.cooldown > 0
              ? `冷却 ${ws.cooldown.toFixed(2)}s`
              : '就绪';
        const ts = this.sim.turrets.find((t) => t.slotIndex === sl.index);
        const rel = ts ? radToDeg(angleDifference(ts.angle, this.sim.hullAngle)) : 0;
        return `<div class="cd-fire-item"><span class="cd-weapon-dot" style="background:${weaponAccentColor(w.id)}"></span>${escapeHtml(sl.label)} · <b>${w.name}</b> <span class="mono">${stateText}</span> · 相对车体 <span class="mono">${rel.toFixed(1)}°</span></div>`;
      });
    this.mustQuery('#cd-fire-strip').innerHTML =
      statusRows.join('') || '<div class="cd-fire-item">当前未安装任何带武器炮塔（纯底盘试驾模式）</div>';
  }

  private metricCard(label: string, valueHtml: string, sub: string): string {
    return `
      <div class="cd-metric">
        <div class="cd-metric-label">${escapeHtml(label)}</div>
        <div class="cd-metric-val">${valueHtml}</div>
        <div class="cd-metric-sub">${escapeHtml(sub)}</div>
      </div>`;
  }

  private renderAllCanvases(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const aw = Math.round(ARENA_W * this.dpr);
    const ah = Math.round(ARENA_H * this.dpr);
    if (this.arenaCanvas.width !== aw || this.arenaCanvas.height !== ah) {
      this.arenaCanvas.width = aw;
      this.arenaCanvas.height = ah;
    }

    const primaryTs = this.sim.turrets[0] ?? null;
    let desiredTurretAngle: number | null = null;
    const aim = this.currentMouseAim();
    if (this.settings.turretMode === 'mouse' && aim && primaryTs) {
      const pos = this.turretWorldPos(primaryTs.slotIndex);
      desiredTurretAngle = Math.atan2(aim.y - pos.y, aim.x - pos.x);
    }

    renderArena({
      ctx: this.arenaCtx,
      dpr: this.dpr,
      width: ARENA_W,
      height: ARENA_H,
      cell: CELL,
      worldW: WORLD_W,
      worldH: WORLD_H,
      viewport: cameraViewport(this.camera, ARENA_W, ARENA_H),
      walls: ALL_WALLS,
      interiorWalls: INTERIOR_WALLS,
      spawn: SPAWN,
      pose: {
        x: this.sim.x,
        y: this.sim.y,
        hullAngle: this.sim.hullAngle,
        hullV: this.sim.hullV,
        hullOmega: this.sim.hullOmega,
        leftTrackV: this.sim.leftTrackV,
        rightTrackV: this.sim.rightTrackV,
        trackGauge: this.settings.trackGauge,
        hullLenG: this.hullLengthGrids(),
        compatible: this.assembled.compatible,
        // 全部炮塔共用的转动平台（车体局部坐标：中心/半径/相对车体转角），所有炮塔都固定在其上
        platform: {
          ...this.platformLocal(),
          angle: this.platformRelAngle(),
        },
        turrets: this.assembled.slots
          .filter((sl) => sl.installed)
          .map((sl) => {
            const pos = this.turretWorldPos(sl.index);
            const ts = this.sim.turrets.find((t) => t.slotIndex === sl.index);
            const ws = this.weaponSims.find((w) => w.slotIndex === sl.index);
            const w = sl.firepower?.weapon ?? null;
            const reloadRatio = !w || !ws ? 1 : ws.reloadLeft > 0 ? clamp(1 - ws.reloadLeft / Math.max(0.01, w.reloadTime), 0, 1) : 1;
            return {
              slotIndex: sl.index,
              x: pos.x * CELL,
              y: pos.y * CELL,
              angle: ts?.angle ?? 0,
              radius: clamp(14 + 3.2 * Math.sqrt(Math.max(0, sl.turretMass)), 15, 27),
              muzzleG: this.muzzleLengthG(sl.index),
              color: weaponAccentColor(sl.firepower?.weapon.id ?? null),
              label: String(sl.index + 1),
              reloadRatio,
              overflow: sl.overflow,
              weaponId: w?.id ?? null,
              recoil: ws?.recoil ?? 0,
            };
          }),
      },
      trails: this.trails,
      trailMaxAge: TRAIL_MAX_AGE,
      shells: this.shells,
      sparks: this.sparks,
      floats: this.floats,
      targets: this.targets.map((t) => ({
        id: t.id,
        x: t.x,
        y: t.y,
        hp: t.hp,
        maxHp: t.maxHp,
        respawnIn: Math.max(0, t.respawnAt - this.simTime),
        defense: this.settings.targetDefense,
      })),
      turretMode: this.settings.turretMode,
      mouseX: this.mouseGridX,
      mouseY: this.mouseGridY,
      pointerInside: this.pointerInside,
      desiredTurretAngle,
      trackPhaseL: this.trackPhaseL,
      trackPhaseR: this.trackPhaseR,
      hullRadius: this.hullRadius(),
    });

    this.gaugeDpr = Math.min(window.devicePixelRatio || 1, 2);
    const gw = Math.round(300 * this.gaugeDpr);
    const gh = Math.round(272 * this.gaugeDpr);
    if (this.gaugeCanvas.width !== gw || this.gaugeCanvas.height !== gh) {
      this.gaugeCanvas.width = gw;
      this.gaugeCanvas.height = gh;
    }
    const [tl, tr] = turretActionsForHull(this.settings.hullMode);
    const b = this.settings.bindings;
    renderGauge({
      ctx: this.gaugeCtx,
      dpr: this.gaugeDpr,
      width: 300,
      height: 272,
      hullAngle: this.sim.hullAngle,
      turretAngle: primaryTs?.angle ?? 0,
      hullV: this.sim.hullV,
      leftTrackV: this.sim.leftTrackV,
      rightTrackV: this.sim.rightTrackV,
      maxSpeed: this.hullDyn.maxSpeed,
      hullModeLabel: this.settings.hullMode === 'wasd' ? '底盘1 WSAD' : '底盘2 WESD履带',
      turretModeLabel:
        this.settings.turretMode === 'mouse'
          ? '炮台1 鼠标'
          : `炮台2 双键 ${formatKeyCode(b[tl])}/${formatKeyCode(b[tr])}`,
    });
  }

  /** 供自动化测试读取的只读快照 */
  getDebugSnapshot(): Record<string, unknown> {
    const [tl, tr] = turretActionsForHull(this.settings.hullMode);
    return {
      hullMode: this.settings.hullMode,
      turretMode: this.settings.turretMode,
      bindings: { ...this.settings.bindings },
      mouseFireButton: this.settings.mouseFireButton,
      mouseFireHeld: this.mouseFireHeld,
      detectorHeld: resolveDetectorHeld(this.pressedCodes, this.settings.bindings),
      activeTurretLeft: tl,
      activeTurretRight: tr,
      capturingAction: this.capturingAction,
      capturingMouseFire: this.capturingMouseFire,
      hullX: this.sim.x,
      hullY: this.sim.y,
      hullAngle: this.sim.hullAngle,
      hullV: this.sim.hullV,
      hullOmega: this.sim.hullOmega,
      leftTrackV: this.sim.leftTrackV,
      rightTrackV: this.sim.rightTrackV,
      turretAngle: this.sim.turrets[0]?.angle ?? 0,
      turretOmega: this.sim.turrets[0]?.omega ?? 0,
      paused: this.paused,
      camera: {
        zoom: this.camera.zoom,
        targetZoom: this.camera.targetZoom,
        x: this.camera.x,
        y: this.camera.y,
        idleTime: this.camera.idleTime,
        wheelHold: this.camera.wheelHold,
        autoReturning: this.camera.autoReturning,
        view: cameraViewport(this.camera, ARENA_W, ARENA_H),
      },
      mouseGridX: this.mouseGridX,
      mouseGridY: this.mouseGridY,
    };
  }
}
