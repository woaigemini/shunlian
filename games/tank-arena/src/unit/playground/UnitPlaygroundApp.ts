/**
 * 完整单位自由组装与操控调试面板（挂载于测试网页 unit-debug.html）
 *
 * - 组装模型全部来自 src/unit（assembleUnit / UnitLibrary），下层计算走 src/bridge；
 * - 武器火力全部来自 src/weapons（四种武器的伤害、穿深、装填、弹速、散布、距离衰减）；
 * - 沙盒弹道为直线匀速飞行，撞墙立即销毁，绝不反弹；靶车按防御值 DEF 结算真实伤害；
 * - 本文件只做操控与调试可视化，不包含贴图美术。
 */

import { corePower, CORE_POWER_PEAKS } from '../../chassis/corePower';
import { armorDefense } from '../../chassis/armor';
import type { ChassisProfileId } from '../../chassis/mobility';
import {
  getChassisSlotCount,
  getRotatedTurretSlotPlacement,
  getTurretPlatformPlacement,
  getTurretSlotPlacement,
} from '../../chassis/mount';
import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  createStarterBlueprints,
  defaultSlotFireControl,
  parseUnitBlueprint,
  resolveInitialSession,
  resolveSlotFireControl,
  serializeLocalSession,
  UnitLibrary,
  type AssembledUnit,
  type CodeDebugMemoryFile,
  type StorageLike,
  type UnitBlueprint,
} from '../index';
import { CODE_DEBUG_MEMORY } from '../savedDebugDefaults';
import { accuracyPercentToSpread } from '../../turret/fireControl';
import { WEAPON_CATALOG, WEAPON_ORDER, weaponAccentColor } from '../../weapons/catalog';
import { dpsAgainst, maxFlightDistance } from '../../weapons/formulas';
import type { WeaponKind, WeaponSpec } from '../../weapons/types';
import {
  computeUnitSurvival,
  createHullLifeState,
  syncHullMaxHp,
  applyWeaponHitToHull,
  applyDamageToHull,
  repairHull,
  resolveCoreExplosion,
  type HullLifeState,
} from '../survival';

/* ───────────────────────── 常量与类型 ───────────────────────── */

const WORLD_W = 26; // 格
const WORLD_H = 17; // 格
const CELL = 40; // px / 格
const ARENA_W = WORLD_W * CELL;
const ARENA_H = WORLD_H * CELL;
const DRAFT_STORAGE_KEY = 'tank.unitPlayground.draft.v1';
const TARGET_MAX_HP = 1000;

interface ArenaWall {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ARENA_WALLS: readonly ArenaWall[] = [
  { x: 0, y: 0, w: WORLD_W, h: 1 },
  { x: 0, y: WORLD_H - 1, w: WORLD_W, h: 1 },
  { x: 0, y: 0, w: 1, h: WORLD_H },
  { x: WORLD_W - 1, y: 0, w: 1, h: WORLD_H },
  { x: 9, y: 3.5, w: 1.2, h: 3.6 },
  { x: 9, y: 10.8, w: 1.2, h: 3.2 },
  { x: 14.5, y: 7.1, w: 2.4, h: 2.8 },
];

interface Shell {
  slotIndex: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  traveled: number;
  maxDistance: number;
  color: string;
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

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
  big: boolean;
}

interface Spark {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  size: number;
}

interface TurretSimState {
  ammo: number;
  cooldown: number;
  reloadLeft: number;
}

interface CombatStats {
  shots: number;
  hits: number;
  fullPen: number;
  partialPen: number;
  blocked: number;
  totalDamage: number;
  kills: number;
}

const PROFILE_LABELS: Record<ChassisProfileId, string> = {
  'armored-car': '装甲车',
  'light-tank': '轻型坦克',
  'medium-tank': '中型坦克',
  'heavy-tank': '重型坦克',
};

const TARGET_PRESETS: readonly { label: string; thickness: number }[] = [
  { label: '40mm 薄甲', thickness: 40 },
  { label: '60mm 轻甲', thickness: 60 },
  { label: '90mm 中甲', thickness: 90 },
  { label: '120mm 重甲', thickness: 120 },
  { label: '200mm 极限甲', thickness: 200 },
];

/* ───────────────────────── 纯工具函数 ───────────────────────── */

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), max);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r <= -Math.PI) r += Math.PI * 2;
  return r;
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
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** 线段与轴对齐矩形求最早交点参数 t ∈ [0,1]（无交返回 null） */
function segmentRectT(x0: number, y0: number, x1: number, y1: number, r: ArenaWall): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-12) {
    if (x0 < r.x || x0 > r.x + r.w) return null;
  } else {
    let t1 = (r.x - x0) / dx;
    let t2 = (r.x + r.w - x0) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(dy) < 1e-12) {
    if (y0 < r.y || y0 > r.y + r.h) return null;
  } else {
    let t1 = (r.y - y0) / dy;
    let t2 = (r.y + r.h - y0) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  return tMin;
}

/** 线段与圆求最早交点参数 t ∈ [0,1]（起点在圆内返回 0，无交返回 null） */
function segmentCircleT(
  x0: number, y0: number, x1: number, y1: number,
  cx: number, cy: number, radius: number,
): number | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return fx * fx + fy * fy <= radius * radius ? 0 : null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  const t2 = (-b + sq) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}

/* ───────────────────────── 主控制器 ───────────────────────── */

export class UnitPlaygroundApp {
  private readonly root: HTMLElement;
  private readonly library: UnitLibrary;
  private blueprint: UnitBlueprint;
  private editingId: string | null = null;
  private assembled: AssembledUnit;
  private sessionSource: 'local' | 'code' | 'default' = 'local';
  private codeMemory: CodeDebugMemoryFile | null = CODE_DEBUG_MEMORY;

  private active = true;
  private rafId = 0;
  private lastTime = 0;
  private simTime = 0;
  private liveUiAccum = 0;

  private readonly keys = new Set<string>();
  private fireHeld = false;
  private mouseGridX = 12;
  private mouseGridY = 8.5;
  private hasMouseAim = false;

  private targetArmorThickness = 90;
  private hullX = 4;
  private hullY = 8.5;
  private hullAngle = -Math.PI / 2;
  private hullV = 0;
  private hullOmega = 0;

  private turretSim: TurretSimState[] = [];
  /** 全部炮塔共用的转动平台：平台世界朝向角（rad）与角速度（rad/s），全部炮塔随平台一起转 */
  private platformAngle = 0;
  private platformOmega = 0;
  private shells: Shell[] = [];
  private floats: FloatText[] = [];
  private sparks: Spark[] = [];
  private targets: TargetDummy[] = [];
  private damageEvents: { t: number; amount: number }[] = [];

  // 底盘独立血条与核心殉爆状态
  private hullLife!: HullLifeState;
  private hullRespawnAt = 0;
  private enemyRetaliation = false;
  private enemyWeaponKind: WeaponKind = 'standard-cannon';
  private enemyCooldowns: number[] = [];
  private enemyShells: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    traveled: number;
    maxDistance: number;
    weapon: WeaponSpec;
  }[] = [];
  private blastWaves: { x: number; y: number; radius: number; age: number; life: number }[] = [];
  private lastBlastText = '';
  private showBlastPreview = true;
  private stats: CombatStats = {
    shots: 0, hits: 0, fullPen: 0, partialPen: 0, blocked: 0, totalDamage: 0, kills: 0,
  };

  constructor(root: HTMLElement) {
    this.root = root;
    this.library = new UnitLibrary();
    const initial = resolveInitialSession({
      localRaw: this.readLocalRaw(),
      codeMemory: this.codeMemory,
      unitExists: (id) => this.library.get(id) !== null,
      fallback: {
        blueprint: createDefaultUnitBlueprint('medium-tank', '中坦自定义一号'),
        targetArmorThickness: 90,
        editingId: null,
      },
    });
    this.blueprint = initial.session.blueprint;
    this.targetArmorThickness = initial.session.targetArmorThickness;
    this.editingId = initial.session.editingId;
    this.sessionSource = initial.source;
    this.assembled = assembleUnit(this.blueprint);

    this.buildSkeleton();
    try {
      const notice = sessionStorage.getItem('tank.up.codeSavedNotice');
      if (notice) {
        sessionStorage.removeItem('tank.up.codeSavedNotice');
        this.setMemNotice(notice, 'var(--emerald)');
        const memEl = this.root.querySelector<HTMLElement>('#up-mem-status');
        if (memEl) memEl.dataset.locked = '1';
      }
    } catch {
      // 忽略
    }
    this.rebuildSlotCards();
    this.ensureTurretSim();
    this.resetVehicle();
    this.initTargets();
    this.bindEvents();
    this.renderLibraryList();
    this.syncReadouts();

    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    // 暴露只读用途的调试句柄，便于浏览器控制台与自动化检查内部坐标与转速
    (window as unknown as { __unitPlayground?: UnitPlaygroundApp }).__unitPlayground = this;
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    this.keys.clear();
    this.fireHeld = false;
    if (active) {
      this.lastTime = performance.now();
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      cancelAnimationFrame(this.rafId);
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.keys.clear();
  }

  /* ───────────── 持久化草稿与机库 ───────────── */

  private readLocalRaw(): string | null {
    try {
      return localStorage.getItem(DRAFT_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  private saveDraft(): void {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        serializeLocalSession({
          blueprint: this.blueprint,
          targetArmorThickness: this.targetArmorThickness,
          editingId: this.editingId,
        }),
      );
    } catch {
      // 存储不可用时忽略
    }
  }

  /* ───────────── 骨架与事件 ───────────── */

  private buildSkeleton(): void {
    this.root.innerHTML = `
      <div class="up-layout">
        <!-- 左侧：玩家单位机库 -->
        <div>
          <section class="up-panel">
            <h3>我的单位机库 <span id="up-lib-count"></span></h3>
            <div class="up-stack">
              <div class="up-row" style="gap:5px">
                ${(['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'] as ChassisProfileId[])
                  .map((p) => `<button type="button" class="up-btn up-mini-btn" data-action="new-unit" data-profile="${p}">新建${PROFILE_LABELS[p]}</button>`)
                  .join('')}
              </div>
              <div id="up-lib-list" class="up-lib-list"></div>
              <div class="up-row" style="gap:5px">
                <button type="button" class="up-btn up-mini-btn danger" data-action="delete-unit">删除当前</button>
                <button type="button" class="up-btn up-mini-btn" data-action="reset-starters">恢复示例机库</button>
              </div>
            </div>
          </section>

          <section class="up-panel">
            <h3>参数记忆 <span>自动 + 代码级</span></h3>
            <div class="up-stack">
              <div id="up-mem-status" class="up-hint-text"></div>
              <div class="up-row" style="gap:5px">
                <button type="button" class="up-btn primary up-mini-btn" data-action="save-code-defaults" style="flex:1 1 100%">写入代码默认参数</button>
                <button type="button" class="up-btn up-mini-btn" data-action="load-code-defaults">读取代码默认</button>
                <button type="button" class="up-btn up-mini-btn" data-action="clear-local-memory">清除本地记忆</button>
              </div>
              <p class="up-hint-text" style="margin:2px 0 0">
                平时每次调整都会自动写进浏览器本地记忆，刷新即恢复（含靶车防御档位与关联机库项）。
                点「写入代码默认参数」会额外写进项目文件 src/unit/savedDebugDefaults.ts，清缓存或换浏览器后代码也默认加载它。
              </p>
            </div>
          </section>

          <section class="up-panel">
            <h3>JSON 导入 / 导出 <span>单位蓝图或机库</span></h3>
            <div class="up-stack">
              <textarea id="up-json-area" class="up-textarea" spellcheck="false" placeholder="点击“导出当前到文本框”或直接粘贴蓝图 JSON"></textarea>
              <div class="up-row" style="gap:5px">
                <button type="button" class="up-btn up-mini-btn" data-action="export-draft">导出当前</button>
                <button type="button" class="up-btn up-mini-btn" data-action="import-merge">导入为新车</button>
                <button type="button" class="up-btn up-mini-btn" data-action="import-replace">覆盖机库</button>
              </div>
              <div id="up-io-msg" class="up-hint-text"></div>
            </div>
          </section>

          <section class="up-panel">
            <h3>浏览器组装自检 <span>对应 npm test 核心断言</span></h3>
            <button type="button" class="up-btn up-mini-btn" data-action="run-selftest">运行组装自检</button>
            <div id="up-selftest-out" class="up-selftest-out" style="margin-top:8px">尚未运行。点击上方按钮在当前浏览器内直接验证组装与弹道逻辑。</div>
          </section>
        </div>

        <!-- 中间：整车状态与操控沙盒 -->
        <div>
          <div class="up-panel">
            <div class="up-row" style="justify-content:space-between; margin-bottom:10px">
              <div class="up-row" style="flex:1">
                <span style="font-size:12px; color:var(--muted)">单位名称</span>
                <input id="up-unit-name" class="up-input" style="max-width:260px" data-field="name" maxlength="40" />
              </div>
              <div class="up-row" style="gap:6px">
                <button type="button" class="up-btn primary" data-action="save-unit" id="up-save-btn">保存到机库</button>
                <button type="button" class="up-btn" data-action="save-as-new">另存为新单位</button>
                <button type="button" class="up-btn" data-action="duplicate-unit">复制草稿</button>
              </div>
            </div>
            <div id="up-banner"></div>
            <div id="up-metrics" class="up-metrics-grid"></div>
          </div>

          <section class="up-panel" id="up-survival-panel">
            <h3>底盘独立血条与核心殉爆 <span id="up-core-state-badge" style="font-family:var(--sans);font-size:12px">核心状态</span></h3>
            <div style="display:flex;justify-content:space-between;font-family:var(--mono);font-size:12px;margin-bottom:4px">
              <span id="up-hull-hp-label">HP -- / --</span>
              <span id="up-hull-def-label" style="color:var(--muted)">抗穿防御 -- DEF</span>
            </div>
            <div style="height:20px;border-radius:99px;background:rgba(7,12,23,0.85);border:1px solid var(--line-strong);overflow:hidden">
              <div id="up-hull-hp-fill" style="height:100%;width:100%;background:var(--emerald);transition:width 0.08s linear"></div>
            </div>
            <p class="up-hint-text" style="margin:6px 0 8px">
              血条为底盘独立结构耐久（只随车体规模 S 变化），与装甲防御分开显示；装甲厚度与倾角只提升抗穿防御 DEF（决定敌弹能否击穿与伤害效率），血量归零即核心被摧毁并殉爆。
            </p>
            <div id="up-blast-stats" style="font-family:var(--mono);font-size:11.5px;color:var(--text);line-height:1.65;background:rgba(7,12,23,0.45);padding:8px 10px;border-radius:8px"></div>
            <div class="up-row" style="gap:5px;flex-wrap:wrap;margin-top:8px">
              <button type="button" class="up-btn up-mini-btn" data-action="repair-hull">修理满血</button>
              <button type="button" class="up-btn up-mini-btn" data-action="detonate-core" style="border-color:rgba(251,113,133,0.6);color:var(--rose)">立即引爆核心测试</button>
              <button type="button" class="up-btn up-mini-btn" data-action="enemy-shot-test">挨一发选定敌炮</button>
              <button type="button" class="up-btn up-mini-btn" data-action="toggle-retaliation" id="up-retaliation-btn">敌方靶车还击：关</button>
              <button type="button" class="up-btn up-mini-btn" data-action="toggle-blast-preview" id="up-blast-preview-btn">爆炸范围圈：开</button>
            </div>
            <div class="up-row" style="gap:8px;margin-top:8px;align-items:center;font-size:12px">
              <span style="color:var(--muted)">敌方试射/还击武器：</span>
              <select id="up-enemy-weapon" style="background:var(--stage);color:var(--text);border:1px solid var(--line-strong);border-radius:6px;padding:4px 8px">
                ${WEAPON_ORDER.map((w) => `<option value="${w}">${WEAPON_CATALOG[w].name}（伤 ${WEAPON_CATALOG[w].damage} / 穿 ${WEAPON_CATALOG[w].penetration}）</option>`).join('')}
              </select>
            </div>
            <div id="up-blast-log" style="margin-top:7px;font-size:12px;color:var(--amber);font-family:var(--mono)">提示：把坦克开到右侧靶车附近再引爆核心，可实测爆炸范围伤害。</div>
          </section>

          <section class="up-panel">
            <div class="up-sandbox-bar">
              <div class="up-row" style="gap:5px" id="up-target-btns">
                <span style="font-size:12px; color:var(--muted); margin-right:4px">靶车装甲防御：</span>
                ${TARGET_PRESETS.map((t) => {
                  const def = Math.round(armorDefense(t.thickness));
                  return `<button type="button" class="up-btn up-mini-btn" data-action="target-armor" data-thickness="${t.thickness}">${t.label} (${def} DEF)</button>`;
                }).join('')}
              </div>
              <div class="up-row" style="gap:5px">
                <button type="button" class="up-btn up-mini-btn" data-action="refill">补满弹药 (C)</button>
                <button type="button" class="up-btn up-mini-btn" data-action="reset-targets">重置靶车 (R)</button>
                <button type="button" class="up-btn up-mini-btn" data-action="reset-vehicle">复位车辆 (T)</button>
                <button type="button" class="up-btn up-mini-btn" data-action="reset-stats">清空实测统计</button>
              </div>
            </div>
            <div class="up-canvas-wrap">
              <canvas id="up-arena" width="${ARENA_W}" height="${ARENA_H}" tabindex="0"></canvas>
            </div>
            <p class="up-hint-text" style="margin:8px 0 10px">
              操控：W / S（或 ↑ / ↓）前进倒车 · A / D（或 ← / →）原地转向（不前进不滑行，只转车体） · 移动鼠标全部炮塔随共用转动平台一起瞄准 · 按住鼠标左键或空格开火（按各武器真实射速与换弹） ·
              快捷键：C 补满弹药 · R 重置靶车 · T 复位车辆。子弹直线匀速飞行、撞墙立即销毁绝不反弹；打在靶车上按当前靶车防御值 DEF 结算穿透与伤害。炮台速度可在右侧滑条调节。
            </p>
            <div id="up-telemetry" style="margin-bottom:10px"></div>
            <div id="up-weapon-status" class="up-stack"></div>
          </section>
        </div>

        <!-- 右侧：玩家自由组装参数 -->
        <div>
          <section class="up-panel">
            <h3>底盘与核心 <span>玩家自由选</span></h3>
            <div class="up-prof-bar" id="up-profile-btns">
              ${(['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'] as ChassisProfileId[])
                .map((p) => `<button type="button" class="up-btn up-profile-btn" data-action="select-profile" data-profile="${p}">
                  ${PROFILE_LABELS[p]}<small>${getChassisSlotCount(p)} 个原生炮塔位</small>
                </button>`)
                .join('')}
            </div>
            <div style="height:10px"></div>
            <div id="up-chassis-sliders">
              ${this.sliderHtml('核心规格 x', 'coreSpec', 0, 1, 0.001)}
              <div class="up-prof-bar" style="margin:2px 0 10px; gap:4px">
                ${CORE_POWER_PEAKS.map((p, i) => `<button type="button" class="up-btn up-mini-btn" data-action="jump-x" data-x="${p.x.toFixed(6)}">峰${i + 1}</button>`).join('')}
                ${[0.2179, 0.4671, 0.7223].map((vx, i) => `<button type="button" class="up-btn up-mini-btn" data-action="jump-x" data-x="${vx}">谷${i + 1}</button>`).join('')}
              </div>
              ${this.sliderHtml('底盘裸自重', 'baseWeight', 1, 30, 0.1)}
              ${this.sliderHtml('装甲厚度', 'armorThickness', 0, 220, 1)}
              ${this.sliderHtml('装甲倾角', 'armorSlopeDeg', 0, 60, 1)}
              ${this.sliderHtml('方向机功率分配', 'turretPowerShare', 0, 1.5, 0.05)}
              ${this.sliderHtml('全部炮台转动速度总倍率', 'turretSpeedScale', 0.1, 3, 0.05)}
            </div>
          </section>

          <section class="up-panel">
            <h3>炮塔位与武器挂载 <span>怎么装你说了算</span></h3>
            <div id="up-slot-cards"></div>
          </section>
        </div>
      </div>

      <datalist id="up-mount-datalist">
        <option value="universal"></option>
        <option value="light-ring"></option>
        <option value="heavy-ring"></option>
      </datalist>
    `;
  }

  private sliderHtml(label: string, field: string, min: number, max: number, step: number): string {
    return `
      <div class="up-slider-row">
        <div class="up-slider-head"><span>${label}</span><b data-bout="${field}">--</b></div>
        <input type="range" data-bfield="${field}" min="${min}" max="${max}" step="${step}" />
      </div>
    `;
  }

  private bindEvents(): void {
    this.root.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!btn) return;
      this.handleAction(btn.dataset.action ?? '', btn.dataset);
    });

    this.root.addEventListener('change', (ev) => {
      const el = (ev.target as HTMLElement).closest<HTMLSelectElement>('#up-enemy-weapon');
      if (!el) return;
      const w = el.value as WeaponKind;
      if (WEAPON_ORDER.includes(w)) {
        this.enemyWeaponKind = w;
        this.syncSurvivalPanel();
      }
    });

    this.root.addEventListener('input', (ev) => {
      const el = ev.target as HTMLElement;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;

      const bfield = el.getAttribute('data-bfield');
      if (bfield && el instanceof HTMLInputElement) {
        const v = Number(el.value);
        if (!Number.isFinite(v)) return;
        if (bfield === 'coreSpec') this.blueprint.coreSpec = v;
        else if (bfield === 'baseWeight') this.blueprint.baseWeight = v;
        else if (bfield === 'armorThickness') this.blueprint.armorThickness = v;
        else if (bfield === 'armorSlopeDeg') this.blueprint.armorSlopeDeg = v;
        else if (bfield === 'turretPowerShare') this.blueprint.turretPowerShare = v;
        else if (bfield === 'turretSpeedScale') this.blueprint.turretSpeedScale = v;
        this.recomputeAll(false);
        return;
      }

      const slotSpeedAttr = el.getAttribute('data-slot-speed');
      if (slotSpeedAttr !== null && el instanceof HTMLInputElement) {
        const slot = this.blueprint.slots[Number(slotSpeedAttr)];
        const v = Number(el.value);
        if (!slot || !Number.isFinite(v)) return;
        slot.traverseFactor = Math.max(0, v);
        this.recomputeAll(false);
        return;
      }

      const fcSlotAttr = el.getAttribute('data-fc-slot');
      if (fcSlotAttr !== null && el instanceof HTMLInputElement) {
        const slot = this.blueprint.slots[Number(fcSlotAttr)];
        const key = el.getAttribute('data-fc');
        const v = Number(el.value);
        if (!slot || !key || !Number.isFinite(v)) return;
        if (key === 'fireRate') slot.fireInterval = Math.min(60, Math.max(0.01, 1 / Math.max(0.05, v)));
        else if (key === 'reloadTime') slot.reloadTime = Math.min(60, Math.max(0, v));
        else if (key === 'magazineSize') slot.magazineSize = Math.min(999, Math.max(1, Math.round(v)));
        else if (key === 'accuracy') slot.spreadDeg = accuracyPercentToSpread(v);
        this.recomputeAll(false);
        return;
      }

      const slotNum = el.getAttribute('data-slot-num');
      if (slotNum !== null && el instanceof HTMLInputElement) {
        const idx = Number(slotNum);
        const key = el.getAttribute('data-key');
        const v = Number(el.value);
        const slot = this.blueprint.slots[idx];
        if (!slot || !key || el.value.trim() === '' || !Number.isFinite(v)) return;
        if (key === 'baseMass') slot.baseMass = Math.max(0, v);
        else if (key === 'extraMass') slot.extraMass = v;
        else if (key === 'inertiaScale') slot.inertiaScale = Math.max(0.1, v);
        else if (key === 'traverseEfficiency') slot.traverseEfficiency = Math.max(0.1, v);
        else if (key === 'traverseFactor') slot.traverseFactor = Math.max(0, v);
        this.recomputeAll(false);
        return;
      }

      const slotText = el.getAttribute('data-slot-text');
      if (slotText !== null && el instanceof HTMLInputElement) {
        const idx = Number(slotText);
        const slot = this.blueprint.slots[idx];
        if (!slot) return;
        slot.mountType = el.value.trim() || 'universal';
        this.recomputeAll(false);
        return;
      }

      if (el.getAttribute('data-field') === 'name') {
        this.blueprint.name = el.value;
        this.saveDraft();
      }
    });

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('pointerup', this.onPointerUp);

    const canvas = this.canvas;
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  }

  private get canvas(): HTMLCanvasElement {
    const cv = this.root.querySelector<HTMLCanvasElement>('#up-arena');
    if (!cv) throw new Error('缺少试驾画布 #up-arena');
    return cv;
  }

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.active || isEditableTarget(ev.target)) return;
    const driveCodes = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space',
    ]);
    if (driveCodes.has(ev.code)) {
      ev.preventDefault();
      this.keys.add(ev.code);
    }
    if (ev.repeat) return;
    if (ev.code === 'KeyC') this.refillWeapons();
    else if (ev.code === 'KeyR') this.resetTargets();
    else if (ev.code === 'KeyT') this.resetVehicle();
  };

  private readonly onKeyUp = (ev: KeyboardEvent): void => {
    this.keys.delete(ev.code);
  };

  private readonly onWindowBlur = (): void => {
    this.keys.clear();
    this.fireHeld = false;
  };

  private readonly onPointerUp = (): void => {
    this.fireHeld = false;
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    this.updateMouseFromEvent(ev);
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    this.updateMouseFromEvent(ev);
    this.canvas.focus({ preventScroll: true });
    if (ev.button === 0) this.fireHeld = true;
  };

  private updateMouseFromEvent(ev: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.mouseGridX = ((ev.clientX - rect.left) / rect.width) * WORLD_W;
    this.mouseGridY = ((ev.clientY - rect.top) / rect.height) * WORLD_H;
    this.hasMouseAim = true;
  }

  /* ───────────── 动作分发 ───────────── */

  private handleAction(action: string, data: DOMStringMap): void {
    const slotIndex = data.slot !== undefined ? Number(data.slot) : -1;

    switch (action) {
      case 'select-profile': {
        const profile = data.profile as ChassisProfileId;
        if (!PROFILE_LABELS[profile]) break;
        const count = getChassisSlotCount(profile);
        this.blueprint.profile = profile;
        this.blueprint.baseWeight = createDefaultUnitBlueprint(profile).baseWeight;
        // 保留玩家已有炮位武器选择；不足原生位数补空槽，多余已装槽保留并标超位由玩家决定去留
        while (this.blueprint.slots.length < count) {
          this.blueprint.slots.push(createSlotAssembly(null, { installed: false }));
        }
        this.recomputeAll(true);
        break;
      }

      case 'jump-x': {
        this.blueprint.coreSpec = clamp(Number(data.x ?? 0), 0, 1);
        this.recomputeAll(false);
        break;
      }

      case 'toggle-slot': {
        const slot = this.blueprint.slots[slotIndex];
        if (!slot) break;
        slot.installed = !slot.installed;
        this.recomputeAll(true);
        break;
      }

      case 'remove-slot': {
        if (slotIndex < 0) break;
        this.blueprint.slots.splice(slotIndex, 1);
        this.recomputeAll(true);
        break;
      }

      case 'slot-weapon': {
        const slot = this.blueprint.slots[slotIndex];
        if (!slot) break;
        const w = data.weapon;
        slot.weaponId = w === 'none' || !w ? null : (w as WeaponKind);
        if (slot.weaponId !== null) slot.installed = true;
        // 切换武器预设时，四项火力参数回到该武器基准，随后玩家可用滑条独立微调
        Object.assign(slot, defaultSlotFireControl(slot.weaponId));
        this.recomputeAll(true);
        break;
      }

      case 'reset-fire-control': {
        const slot = this.blueprint.slots[slotIndex];
        if (!slot) break;
        Object.assign(slot, defaultSlotFireControl(slot.weaponId));
        this.recomputeAll(true);
        break;
      }

      case 'target-armor': {
        this.targetArmorThickness = Number(data.thickness ?? 90);
        this.saveDraft();
        this.syncSandboxButtons();
        this.syncReadouts();
        break;
      }

      case 'refill':
        this.refillWeapons();
        break;
      case 'reset-targets':
        this.resetTargets();
        break;
      case 'reset-vehicle':
        this.resetVehicle();
        break;
      case 'reset-stats':
        this.resetStats();
        break;
      case 'repair-hull':
        this.repairPlayer();
        break;
      case 'detonate-core':
        if (this.hullLife.coreDestroyed) repairHull(this.hullLife, this.hullLife.maxHp);
        applyDamageToHull(this.hullLife, this.hullLife.maxHp + 10);
        this.triggerCoreExplosion();
        break;
      case 'enemy-shot-test': {
        if (this.hullLife.coreDestroyed) {
          this.lastBlastText = '核心已损毁：请先点「修理满血」或等待自动重生后再测试受击。';
          this.syncSurvivalPanel();
          break;
        }
        const w = WEAPON_CATALOG[this.enemyWeaponKind];
        // 在有效射程内（3 格）模拟一发敌方炮弹命中车体正面
        const res = applyWeaponHitToHull(this.hullLife, w, this.assembled.summary.frontDefense, 3);
        if (res.hit.damage > 0) {
          this.floats.push({
            x: this.hullX, y: this.hullY - 1.2,
            text: `-${Math.round(res.damageTaken)}`,
            color: res.hit.penetrated ? '#fb7185' : '#fbbf24',
            age: 0, life: 0.9, big: true,
          });
          this.sparks.push({ x: this.hullX, y: this.hullY, age: 0, life: 0.22, color: '#fb7185', size: 8 });
        } else {
          this.floats.push({
            x: this.hullX, y: this.hullY - 1.2,
            text: '未击穿', color: '#94a3b8', age: 0, life: 0.8, big: false,
          });
          this.sparks.push({ x: this.hullX, y: this.hullY, age: 0, life: 0.2, color: '#cbd5e1', size: 5 });
        }
        if (res.coreDestroyedNow) this.triggerCoreExplosion();
        this.syncSurvivalPanel();
        break;
      }
      case 'toggle-retaliation':
        this.enemyRetaliation = !this.enemyRetaliation;
        this.enemyShells = [];
        this.enemyCooldowns = this.targets.map(() => 0.3);
        this.syncSurvivalPanel();
        break;
      case 'toggle-blast-preview':
        this.showBlastPreview = !this.showBlastPreview;
        this.syncSurvivalPanel();
        break;

      case 'new-unit': {
        const profile = data.profile as ChassisProfileId;
        this.blueprint = createDefaultUnitBlueprint(profile);
        this.editingId = null;
        this.recomputeAll(true);
        this.renderLibraryList();
        this.resetVehicle();
        break;
      }

      case 'save-unit': {
        const name = this.blueprint.name.trim() || '未命名单位';
        this.blueprint.name = name;
        const saved =
          this.editingId !== null
            ? this.library.save({ ...this.blueprint, id: this.editingId })
            : this.library.create(this.blueprint);
        this.editingId = saved.id;
        this.blueprint = saved;
        this.saveDraft();
        this.renderLibraryList();
        this.syncReadouts();
        this.setIoMessage(`已保存到机库：「${saved.name}」`);
        break;
      }

      case 'save-as-new':
      case 'duplicate-unit': {
        const copy = parseUnitBlueprint(JSON.parse(JSON.stringify(this.blueprint)));
        copy.name = action === 'duplicate-unit' ? `${copy.name} 副本` : copy.name;
        const created = this.library.create(copy);
        this.editingId = created.id;
        this.blueprint = created;
        this.saveDraft();
        this.renderLibraryList();
        this.syncReadouts();
        this.setIoMessage(`已另存为新单位：「${created.name}」`);
        break;
      }

      case 'load-unit': {
        const bp = this.library.get(data.id ?? '');
        if (!bp) break;
        this.blueprint = bp;
        this.editingId = bp.id;
        this.recomputeAll(true);
        this.renderLibraryList();
        this.resetVehicle();
        this.setIoMessage(`已载入机库单位「${bp.name}」，可直接操控调试`);
        break;
      }

      case 'delete-unit': {
        if (this.editingId !== null) {
          this.library.remove(this.editingId);
          this.editingId = null;
          this.saveDraft();
          this.renderLibraryList();
          this.syncReadouts();
          this.setIoMessage('已从机库删除当前单位（当前编辑草稿仍保留，可另存）');
        } else {
          this.setIoMessage('当前草稿尚未入库，无需删除');
        }
        break;
      }

      case 'reset-starters': {
        this.library.resetToStarters();
        this.editingId = null;
        this.saveDraft();
        this.renderLibraryList();
        this.syncReadouts();
        this.setIoMessage('已恢复 3 辆示例起始单位到机库');
        break;
      }

      case 'save-code-defaults': {
        void this.saveCodeDefaults();
        break;
      }

      case 'load-code-defaults': {
        if (!this.codeMemory) {
          this.setMemNotice('代码默认文件尚未写入参数（src/unit/savedDebugDefaults.ts 为空）', 'var(--amber)');
          break;
        }
        this.applyMemorySession(this.codeMemory.playground);
        this.setMemNotice('已从代码默认文件读取参数（同时已同步到本地记忆）', 'var(--emerald)');
        break;
      }

      case 'clear-local-memory': {
        try {
          localStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // 忽略
        }
        if (this.codeMemory) {
          this.applyMemorySession(this.codeMemory.playground);
          this.sessionSource = 'code';
          this.setMemNotice('已清除本地记忆，当前参数完全来自代码默认文件（代码已记住）', 'var(--emerald)');
        } else {
          this.blueprint = createDefaultUnitBlueprint('medium-tank', '中坦自定义一号');
          this.targetArmorThickness = 90;
          this.editingId = null;
          this.recomputeAll(true);
          this.renderLibraryList();
          this.sessionSource = 'default';
          this.setMemNotice('已清除本地记忆（代码默认文件尚未写入，当前回退出厂默认）', 'var(--amber)');
        }
        break;
      }

      case 'export-draft': {
        const area = this.textArea;
        area.value = JSON.stringify(this.blueprint, null, 2);
        this.setIoMessage('已把当前草稿导出到文本框，可复制保存');
        break;
      }

      case 'export-library': {
        this.textArea.value = this.library.exportAllJson();
        this.setIoMessage('已把整个机库导出到文本框');
        break;
      }

      case 'import-merge':
      case 'import-replace': {
        const mode = action === 'import-replace' ? 'replace' : 'merge';
        const res = this.library.importJson(this.textArea.value, mode);
        if (res.imported > 0 || mode === 'merge') {
          const list = this.library.list();
          if (res.imported > 0 && list.length > 0) {
            const last = list[list.length - 1];
            if (last) {
              this.blueprint = last;
              this.editingId = last.id;
              this.recomputeAll(true);
            }
          }
          this.renderLibraryList();
          this.syncReadouts();
          this.saveDraft();
        }
        this.setIoMessage(
          `导入完成：成功 ${res.imported} 辆，跳过 ${res.skipped} 项${
            res.errors.length ? `（${res.errors[0]}）` : ''
          }`,
        );
        break;
      }

      case 'run-selftest': {
        this.runSelfTest();
        break;
      }

      default:
        break;
    }
  }

  private get textArea(): HTMLTextAreaElement {
    const el = this.root.querySelector<HTMLTextAreaElement>('#up-json-area');
    if (!el) throw new Error('缺少 JSON 文本框');
    return el;
  }

  private setIoMessage(text: string): void {
    const el = this.root.querySelector('#up-io-msg');
    if (el) el.textContent = text;
  }

  /* ───────────── 同步与重算 ───────────── */

  private recomputeAll(structural: boolean): void {
    this.assembled = assembleUnit(this.blueprint);
    if (this.hullLife) {
      syncHullMaxHp(this.hullLife, computeUnitSurvival(this.assembled).maxHullHp, true);
    }
    this.ensureTurretSim();
    this.sessionSource = 'local';
    this.saveDraft();
    const statusEl = this.root.querySelector<HTMLElement>('#up-mem-status');
    if (statusEl) delete statusEl.dataset.locked;
    if (structural) this.rebuildSlotCards();
    this.syncReadouts();
  }

  private ensureTurretSim(): void {
    const need = this.blueprint.slots.length;
    while (this.turretSim.length < need) {
      const slotIdx = this.turretSim.length;
      const weaponId = this.blueprint.slots[slotIdx]?.weaponId ?? null;
      const w = weaponId ? WEAPON_CATALOG[weaponId] : null;
      this.turretSim.push({
        ammo: w ? w.magazineSize : 0,
        cooldown: 0,
        reloadLeft: 0,
      });
    }
    if (this.turretSim.length > need) this.turretSim.length = need;

    // 换武器时自动补满新武器弹药并重置装填，方便立即试射对比
    this.blueprint.slots.forEach((slot, i) => {
      const ts = this.turretSim[i];
      if (!ts) return;
      const effMag = resolveSlotFireControl(slot).magazineSize;
      const w = slot.weaponId
        ? { ...WEAPON_CATALOG[slot.weaponId], magazineSize: effMag }
        : null;
      const sig = `${slot.weaponId}|${slot.installed}|${effMag}`;
      const tagged = ts as TurretSimState & { sig?: string };
      if (tagged.sig !== sig) {
        tagged.sig = sig;
        ts.ammo = w && slot.installed ? w.magazineSize : 0;
        ts.reloadLeft = 0;
        ts.cooldown = 0;
      }
    });
  }

  private rebuildSlotCards(): void {
    const wrap = this.root.querySelector<HTMLElement>('#up-slot-cards');
    if (!wrap) return;
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const nativeSpecs = this.assembled.slots;

    wrap.innerHTML = this.blueprint.slots
      .map((slot, i) => {
        const info = nativeSpecs.find((s) => s.index === i);
        const label = info ? info.label : i < nativeCount ? (i === 0 ? '主炮位' : '副炮位') : `超位炮位 ${i + 1}`;
        const overflow = i >= nativeCount;
        const w = slot.weaponId ? WEAPON_CATALOG[slot.weaponId] : null;
        const wDesc = w
          ? `${w.name} ${w.caliberMm}mm · 伤${w.damage}/穿${w.penetration} · ${w.magazineSize > 1 ? `${w.magazineSize}发×${w.fireInterval}s` : `${w.reloadTime}s/发`} · 初速${w.muzzleVelocity} · 满伤射程${w.effectiveRange}格`
          : slot.installed
            ? '纯炮塔座（未挂武器）：只有质量与转向，不提供火力'
            : '该炮位当前空置（质量 0，不影响机动）';

        const weaponBtns = [
          { id: 'none', label: '无武器' },
          ...WEAPON_ORDER.map((id) => ({ id, label: WEAPON_CATALOG[id].name })),
        ]
          .map(
            (item) =>
              `<button type="button" class="up-btn up-mini-btn ${(slot.weaponId ?? 'none') === item.id && (item.id === 'none' || slot.installed) ? 'active' : ''}" data-action="slot-weapon" data-slot="${i}" data-weapon="${item.id}">${item.label}</button>`,
          )
          .join('');

        return `
          <div class="up-slot-card ${overflow ? 'overflow' : ''}" data-slot-card="${i}">
            <div class="up-slot-head">
              <span>${escapeHtml(label)} ${
                !overflow && nativeCount >= 2
                  ? `<span class="up-badge ${i === 0 ? 'ok' : 'warn'}">${i === 0 ? '大接口' : '小接口'} · 上限 ${(info ? info.maxTurretMass : 0).toFixed(1)}t</span>`
                  : `<span class="up-badge">上限 ${(info ? info.maxTurretMass : 0).toFixed(1)}t</span>`
              } ${overflow ? '<span class="up-badge bad">超位</span>' : ''}</span>
              <div class="up-row" style="gap:4px">
                <button type="button" class="up-btn up-mini-btn ${slot.installed ? 'active' : ''}" data-action="toggle-slot" data-slot="${i}">${slot.installed ? '已安装' : '空置'}</button>
                ${overflow ? `<button type="button" class="up-btn up-mini-btn danger" data-action="remove-slot" data-slot="${i}">移除</button>` : ''}
              </div>
            </div>
            <div class="up-weapon-btns">${weaponBtns}</div>
            <div class="up-weapon-desc" data-slot-desc="${i}">${escapeHtml(wDesc)}</div>
            <div class="up-slider-row" style="margin:2px 0 8px; padding:6px 8px; background:rgba(56,189,248,0.07); border:1px solid rgba(56,189,248,0.2); border-radius:8px">
              <div class="up-slider-head"><span><strong>本炮塔转动速度</strong>（滑条直接调）</span><b data-slot-speed-out="${i}">--</b></div>
              <input type="range" data-slot-speed="${i}" min="0.1" max="3" step="0.05" value="${slot.traverseFactor}" />
            </div>
            <div class="up-tune-grid">
              ${this.numInputHtml('炮塔座质量 t', i, 'baseMass', slot.baseMass, '0.1', '0')}
              ${this.numInputHtml('额外配重 t(±)', i, 'extraMass', slot.extraMass, '0.5', '-10')}
              ${this.numInputHtml('惯量倍率', i, 'inertiaScale', slot.inertiaScale, '0.05', '0.1')}
              ${this.numInputHtml('方向机效率', i, 'traverseEfficiency', slot.traverseEfficiency, '0.05', '0.1')}
            </div>
            <div style="margin-top:8px; padding:8px; border:1px solid var(--line); border-radius:8px; background:rgba(15,23,42,0.45)">
              <div class="up-row" style="justify-content:space-between; margin-bottom:5px">
                <strong style="font-size:11.5px; color:var(--text)">炮台火力与准确度</strong>
                <button type="button" class="up-btn up-mini-btn" data-action="reset-fire-control" data-slot="${i}" style="padding:2px 6px; font-size:10px">恢复武器默认</button>
              </div>
              ${this.fireSliderHtml(i, 'fireRate', '射速（发/秒）', 0.1, 15, 0.05)}
              ${this.fireSliderHtml(i, 'reloadTime', '换弹时间（秒）', 0.1, 8, 0.1)}
              ${this.fireSliderHtml(i, 'magazineSize', '弹药容量（发）', 1, 120, 1)}
              ${this.fireSliderHtml(i, 'accuracy', '准确度（越右越准）', 0, 100, 1)}
              <div class="up-weapon-desc" data-fc-summary="${i}" style="margin:4px 0 0"></div>
            </div>
            <div style="margin-top:6px">
              <div class="up-tune-item">座圈类型
                <input type="text" class="up-input" list="up-mount-datalist" data-slot-text="${i}" value="${escapeHtml(slot.mountType)}" />
              </div>
            </div>
            <div class="up-slot-out" data-slot-out="${i}">--</div>
          </div>
        `;
      })
      .join('');
  }

  private numInputHtml(label: string, slotIndex: number, key: string, value: number, step: string, min: string): string {
    return `
      <label class="up-tune-item">${label}
        <input type="number" class="up-input" data-slot-num="${slotIndex}" data-key="${key}" value="${value}" step="${step}" min="${min}" />
      </label>
    `;
  }

  private fireSliderHtml(slotIndex: number, key: string, label: string, min: number, max: number, step: number): string {
    return `
      <div class="up-slider-row" style="margin-bottom:5px">
        <div class="up-slider-head"><span>${label}</span><b data-fc-out="${slotIndex}-${key}">--</b></div>
        <input type="range" data-fc-slot="${slotIndex}" data-fc="${key}" min="${min}" max="${max}" step="${step}" />
      </div>
    `;
  }

  private syncReadouts(): void {
    const u = this.assembled;
    const s = u.summary;

    // 名称与保存按钮
    const nameInput = this.root.querySelector<HTMLInputElement>('[data-field="name"]');
    if (nameInput && document.activeElement !== nameInput) nameInput.value = this.blueprint.name;
    const saveBtn = this.root.querySelector<HTMLButtonElement>('#up-save-btn');
    if (saveBtn) saveBtn.textContent = this.editingId !== null ? '保存修改到该机库单位' : '保存为新单位到机库';

    // 横幅与问题列表
    const banner = this.root.querySelector<HTMLElement>('#up-banner');
    if (banner) {
      const head = u.compatible
        ? `<span class="up-badge ok">✔ 组装合规，可进入对战</span> <span style="color:var(--muted)">共 ${s.mountedCount} 个已装炮塔（原生 ${s.slotCount} 位）</span>`
        : `<span class="up-badge bad">✖ 存在违规搭配 / 沙盒滑条改动（仅试车场可试驾，不能进入对战）</span>`;
      const lines = u.issues
        .map(
          (iss) =>
            `<div class="up-issue-line ${iss.level}">${iss.level === 'error' ? '✖' : '▲'} [${iss.code}] ${escapeHtml(iss.message)}</div>`,
        )
        .join('');
      banner.innerHTML = `<div class="up-banner ${u.compatible ? 'ok' : 'bad'}" style="margin-bottom:0">${head}${lines}</div>`;
    }

    // 整车指标卡片
    const metrics = this.root.querySelector<HTMLElement>('#up-metrics');
    if (metrics) {
      metrics.innerHTML = `
        ${this.metricCard('整车战斗全重', `${s.totalCombatWeight.toFixed(2)}<small>t</small>`, `底盘+甲 ${s.hullWeight.toFixed(2)}t + 炮塔 ${s.totalTurretMass.toFixed(2)}t`)}
        ${this.metricCard('最大线速度', `${s.maxSpeed.toFixed(2)}<small>格/s</small>`, `启动加速度 ${s.launchAcceleration.toFixed(2)} 格/s²`)}
        ${this.metricCard('车体最大转向', `${s.maxTurnSpeedDeg.toFixed(0)}<small>°/s</small>`, `αmax ${s.maxTurnAcceleration.toFixed(2)} rad/s²`)}
        ${this.metricCard('核心动力 P(x)', `${s.corePower.toFixed(3)}<small>PU</small>`, `功重比 ${s.powerToWeight.toFixed(4)} PU/t`)}
        ${this.metricCard('正面等效防御', `${s.frontDefense.toFixed(0)}<small>DEF</small>`, `甲厚 ${this.blueprint.armorThickness}mm · 倾角 ${this.blueprint.armorSlopeDeg}°`)}
        ${this.metricCard('装甲重量', `${s.armorWeight.toFixed(2)}<small>t</small>`, `比防御 ${s.armorDefensePerTon.toFixed(2)} DEF/t`)}
        ${this.metricCard('整车满穿持续 DPS', `${s.totalSustainedDps.toFixed(0)}`, `各武器独立满穿 DPS 之和`)}
        ${this.metricCard('满穿一轮齐射', `${s.totalAlphaDamage.toFixed(0)}<small>伤</small>`, `全部已装武器单发之和`)}
      `;
    }

    // 滑条数值与读数（不覆盖正在拖动的控件）
    this.root.querySelectorAll<HTMLInputElement>('[data-bfield]').forEach((input) => {
      const f = input.getAttribute('data-bfield');
      if (!f) return;
      const raw = this.blueprint[f as keyof UnitBlueprint];
      const val = raw === undefined ? (f === 'turretSpeedScale' ? 1 : 0) : Number(raw);
      if (document.activeElement !== input) input.value = String(val);
    });

    const setOut = (key: string, text: string) => {
      const el = this.root.querySelector(`[data-bout="${key}"]`);
      if (el) el.textContent = text;
    };
    const x = this.blueprint.coreSpec;
    const onPeak = CORE_POWER_PEAKS.some((p) => Math.abs(p.x - x) < 0.02);
    setOut('coreSpec', `${x.toFixed(3)} · P=${corePower(x).toFixed(3)}PU${onPeak ? '（共振甜区）' : ''}`);
    setOut('baseWeight', `${this.blueprint.baseWeight.toFixed(1)} t`);
    setOut('armorThickness', `${this.blueprint.armorThickness} mm`);
    setOut('armorSlopeDeg', `${this.blueprint.armorSlopeDeg}°`);
    setOut('turretPowerShare', `${this.blueprint.turretPowerShare.toFixed(2)} ×`);
    setOut('turretSpeedScale', `${(this.blueprint.turretSpeedScale ?? 1).toFixed(2)} ×（所有炮台共同乘算）`);

    // 底盘按钮高亮
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="select-profile"]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.profile === this.blueprint.profile);
    });

    // 各炮位卡片读数与输入同步
    const targetDef = armorDefense(this.targetArmorThickness);
    for (const slot of u.slots) {
      const descEl = this.root.querySelector(`[data-slot-desc="${slot.index}"]`);
      if (descEl) {
        const w = slot.firepower?.weapon ?? null;
        descEl.textContent = w
          ? `${w.name} ${w.caliberMm}mm · 伤${w.damage}/穿${w.penetration} · ${w.magazineSize > 1 ? `${w.magazineSize}发×${w.fireInterval}s，换弹${w.reloadTime}s` : `${w.reloadTime}s/发`} · 初速${w.muzzleVelocity}格/s · 满伤射程${w.effectiveRange}格`
          : slot.installed
            ? '纯炮塔座（未挂武器）：只有质量与转向，不提供火力'
            : '该炮位当前空置（质量 0，不影响机动）';
      }

      const outEl = this.root.querySelector<HTMLElement>(`[data-slot-out="${slot.index}"]`);
      if (outEl) {
        const lines: string[] = [];
        if (slot.installed && slot.turretSpec) {
          lines.push(
            `炮塔质量 ${slot.turretMass.toFixed(2)}t / 上限 ${slot.maxTurretMass.toFixed(1)}t · 最大转向 ${slot.maxTurnSpeedDeg.toFixed(0)}°/s (${slot.maxTurnSpeed.toFixed(2)} rad/s)`,
            `转向角加速度峰值 ${slot.maxTurnAcceleration.toFixed(1)} rad/s²`,
          );
          if (slot.firepower) {
            const oneShot = u.evaluateSlotFire(slot.index, targetDef, 0)?.damage ?? 0;
            const dpsNow = dpsAgainst(slot.firepower.weapon, targetDef, { distance: 0 });
            lines.push(
              `对当前靶甲(${Math.round(targetDef)} DEF)：单发 ${oneShot.toFixed(0)} 伤 · 近距持续 DPS ${dpsNow.toFixed(0)}`,
            );
          } else {
            lines.push('未搭载武器：无火力输出');
          }
        } else {
          lines.push('空置中（不计入整车重量与火力）');
        }
        outEl.textContent = lines.join('\n');
        outEl.style.whiteSpace = 'pre-line';
      }

      const choice = this.blueprint.slots[slot.index];
      if (choice) {
        this.root.querySelectorAll<HTMLInputElement>(`[data-slot-num="${slot.index}"]`).forEach((inp) => {
          const key = inp.getAttribute('data-key');
          if (!key || document.activeElement === inp) return;
          const numVal = Number((choice as unknown as Record<string, number | undefined>)[key] ?? 0);
          inp.value = String(Number(numVal.toFixed(3)));
        });
        const speedSlider = this.root.querySelector<HTMLInputElement>(`[data-slot-speed="${slot.index}"]`);
        if (speedSlider && document.activeElement !== speedSlider) {
          speedSlider.value = String(choice.traverseFactor);
        }
        const textInp = this.root.querySelector<HTMLInputElement>(`[data-slot-text="${slot.index}"]`);
        if (textInp && document.activeElement !== textInp) textInp.value = choice.mountType;
      }
      const speedOut = this.root.querySelector<HTMLElement>(`[data-slot-speed-out="${slot.index}"]`);
      if (speedOut) {
        const tf = choice?.traverseFactor ?? 1;
        speedOut.textContent = slot.installed
          ? `${tf.toFixed(2)}× → 最大 ${slot.maxTurnSpeedDeg.toFixed(0)}°/s`
          : `${tf.toFixed(2)}×（未装）`;
      }
    }

    this.syncFireControlInputs();
    this.syncSandboxButtons();
    this.syncMemoryStatus();
    this.syncSurvivalPanel();
  }

  private syncFireControlInputs(): void {
    for (const slot of this.assembled.slots) {
      const fc = slot.fireControl;
      const idx = slot.index;
      const values: Record<string, { slider: string; text: string }> = {
        fireRate: {
          slider: String(Number(fc.burstShotsPerSec.toFixed(3))),
          text: `${(1 / fc.fireInterval).toFixed(2)} 发/s（间隔 ${fc.fireInterval.toFixed(2)}s）`,
        },
        reloadTime: {
          slider: String(Number(fc.reloadTime.toFixed(2))),
          text: `${fc.reloadTime.toFixed(2)} s`,
        },
        magazineSize: {
          slider: String(fc.magazineSize),
          text: `${fc.magazineSize} 发/匣`,
        },
        accuracy: {
          slider: String(Math.round(fc.accuracyPercent)),
          text: `准确度 ${fc.accuracyPercent.toFixed(0)}%（散布 ±${fc.spreadDeg.toFixed(2)}°）`,
        },
      };

      for (const [key, item] of Object.entries(values)) {
        const slider = this.root.querySelector<HTMLInputElement>(
          `[data-fc-slot="${idx}"][data-fc="${key}"]`,
        );
        if (slider && document.activeElement !== slider) slider.value = item.slider;
        const out = this.root.querySelector(`[data-fc-out="${idx}-${key}"]`);
        if (out) out.textContent = item.text;
      }

      const summary = this.root.querySelector(`[data-fc-summary="${idx}"]`);
      if (summary) {
        const base = `弹匣循环 ${fc.cycleDuration.toFixed(2)}s · 持续射速 ${fc.sustainedShotsPerSec.toFixed(2)} 发/s · 10格偏移半径 ±${fc.dispersionRadiusAt10.toFixed(2)}格`;
        const dps = slot.firepower
          ? ` · 满穿持续 DPS ${slot.firepower.sustainedDps.toFixed(0)}（爆发 ${slot.firepower.burstDps.toFixed(0)}）`
          : ' · 未装武器（无伤害输出）';
        summary.textContent = base + dps;
      }
    }
  }

  private setMemNotice(text: string, color: string): void {
    const el = this.root.querySelector<HTMLElement>('#up-mem-status');
    if (el) {
      el.textContent = text;
      el.style.color = color;
    }
  }

  private applyMemorySession(session: { blueprint: UnitBlueprint; targetArmorThickness: number; editingId: string | null }): void {
    this.blueprint = parseUnitBlueprint(JSON.parse(JSON.stringify(session.blueprint)));
    this.targetArmorThickness =
      Number.isFinite(session.targetArmorThickness) && session.targetArmorThickness >= 0
        ? session.targetArmorThickness
        : 90;
    this.editingId =
      session.editingId !== null && this.library.get(session.editingId) !== null
        ? session.editingId
        : null;
    this.recomputeAll(true);
    this.renderLibraryList();
  }

  private syncMemoryStatus(): void {
    const noticeEl = this.root.querySelector<HTMLElement>('#up-mem-status');
    if (!noticeEl) return;
    if (noticeEl.dataset.locked === '1') return; // 刚显示过操作结果提示时不覆盖

    let savedText = '代码默认文件尚未写入参数';
    if (this.codeMemory?.savedAt) {
      try {
        savedText = `代码默认已记忆于 ${new Date(this.codeMemory.savedAt).toLocaleString()}`;
      } catch {
        savedText = '代码默认文件已存在记忆';
      }
    }
    noticeEl.style.color = '';
    noticeEl.textContent = `本次页面启动来源：${this.sessionSource === 'local' ? '浏览器本地记忆' : this.sessionSource === 'code' ? '代码默认文件' : '出厂默认草稿'} · ${savedText}`;
  }

  private async saveCodeDefaults(): Promise<void> {
    const payload: CodeDebugMemoryFile = {
      savedAt: new Date().toISOString(),
      playground: {
        blueprint: parseUnitBlueprint(JSON.parse(JSON.stringify(this.blueprint))),
        targetArmorThickness: this.targetArmorThickness,
        editingId: this.editingId,
      },
    };

    // 写入本地记忆保持一致
    this.saveDraft();
    try {
      sessionStorage.setItem(
        'tank.up.codeSavedNotice',
        '✔ 代码已记住你的最后调试参数：已写入 src/unit/savedDebugDefaults.ts（换浏览器或清除本地缓存后也会默认加载它）',
      );
    } catch {
      // 忽略
    }
    this.setMemNotice('正在写入代码文件 src/unit/savedDebugDefaults.ts …', 'var(--amber)');

    try {
      const endpoints = ['/__save-debug-defaults', 'http://127.0.0.1:5290/save-debug-defaults'];
      let data: { ok?: boolean; savedAt?: string; error?: string } | null = null;
      let lastErr: unknown = null;

      for (const url of endpoints) {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            lastErr = new Error(`HTTP ${res.status}`);
            continue;
          }
          const contentType = res.headers.get('content-type') || '';
          if (!contentType.includes('application/json')) {
            lastErr = new Error('接口未返回 JSON');
            continue;
          }
          const json = (await res.json()) as { ok?: boolean; savedAt?: string; error?: string };
          if (json.ok) {
            data = json;
            break;
          }
          lastErr = new Error(json.error || '写入被拒');
        } catch (e) {
          lastErr = e;
        }
      }

      if (!data) throw lastErr instanceof Error ? lastErr : new Error('存盘服务未响应');

      this.codeMemory = {
        ...payload,
        savedAt: typeof data.savedAt === 'string' ? data.savedAt : payload.savedAt,
      };
      this.sessionSource = 'code';
      this.setMemNotice(
        '✔ 已写入代码文件 src/unit/savedDebugDefaults.ts！代码已永久记住这套参数（页面若因代码更新自动刷新属正常）。',
        'var(--emerald)',
      );
      const noticeEl = this.root.querySelector<HTMLElement>('#up-mem-status');
      if (noticeEl) noticeEl.dataset.locked = '1';
    } catch (err) {
      try {
        sessionStorage.removeItem('tank.up.codeSavedNotice');
      } catch {
        // 忽略
      }
      this.setMemNotice(
        `✖ 写入代码文件失败：${err instanceof Error ? err.message : String(err)}。请确认通过 npm run dev 开发服务器访问本页（本地浏览器记忆仍然已保存）。`,
        'var(--rose)',
      );
      const noticeEl = this.root.querySelector<HTMLElement>('#up-mem-status');
      if (noticeEl) noticeEl.dataset.locked = '1';
    }
  }

  private metricCard(label: string, valueHtml: string, sub: string): string {
    return `
      <div class="up-metric">
        <div class="up-metric-label">${label}</div>
        <div class="up-metric-val">${valueHtml}</div>
        <div class="up-metric-sub">${escapeHtml(sub)}</div>
      </div>
    `;
  }

  private syncSandboxButtons(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-action="target-armor"]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.thickness) === this.targetArmorThickness);
    });
  }

  private renderLibraryList(): void {
    const wrap = this.root.querySelector<HTMLElement>('#up-lib-list');
    if (!wrap) return;
    const items = this.library.list();
    const countEl = this.root.querySelector('#up-lib-count');
    if (countEl) countEl.textContent = `${items.length} 辆`;

    if (items.length === 0) {
      wrap.innerHTML = `<div class="up-hint-text">机库为空。在右侧调好搭配后点击“保存为新单位到机库”。</div>`;
      return;
    }

    wrap.innerHTML = items
      .map((bp) => {
        const u = assembleUnit(bp);
        const weapons = u.slots
          .filter((s) => s.installed)
          .map((s) => (s.firepower ? s.firepower.weapon.name : '空塔'))
          .join('+') || '全空置';
        const selected = this.editingId !== null && this.editingId === bp.id;
        return `
          <div class="up-lib-card ${selected ? 'selected' : ''}" data-action="load-unit" data-id="${escapeHtml(bp.id)}">
            <div class="up-lib-name">
              <span>${escapeHtml(bp.name)}</span>
              <span class="up-badge ${u.compatible ? 'ok' : 'bad'}">${u.compatible ? '合规' : '违规'}</span>
            </div>
            <div class="up-lib-meta">${PROFILE_LABELS[bp.profile]} · ${escapeHtml(weapons)} · ${u.summary.totalCombatWeight.toFixed(1)}t · ${u.summary.maxSpeed.toFixed(1)}格/s</div>
          </div>
        `;
      })
      .join('') + `
      <div class="up-row" style="gap:5px; margin-top:4px">
        <button type="button" class="up-btn up-mini-btn" data-action="export-library">导出整个机库 JSON</button>
      </div>
    `;
  }

  /* ───────────── 沙盒初始化与操控 ───────────── */

  private hullDimsGrids(): { len: number; wid: number } {
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const areaScale = this.blueprint.areaScale ?? (this.blueprint.profile === 'armored-car' ? 0.8 : this.blueprint.profile === 'medium-tank' ? 1.2 : this.blueprint.profile === 'heavy-tank' ? 1.5 : 1);
    const sFactor = 0.92 + 0.08 * Math.min(areaScale, 2);
    const len = (nativeCount >= 2 ? 2.35 : 2.15) * sFactor;
    const wid = (nativeCount >= 2 ? 2.05 : 1.62) * sFactor;
    return { len, wid };
  }

  /** 平台相对车体的转角（rad）：全部炮塔共用这一块转动平台，一起随平台回转 */
  private platformRelAngle(): number {
    return wrapAngle(this.platformAngle - this.hullAngle);
  }

  /** 炮塔安装座在车体局部坐标中的当前位置（固定在平台上，随平台转角绕平台中心公转） */
  private turretLocalOffset(slotIndex: number): [number, number] {
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    const { len, wid } = this.hullDimsGrids();
    const p = getRotatedTurretSlotPlacement(slotIndex, nativeCount, len, wid, this.platformRelAngle());
    return [p.x, p.y];
  }

  private turretWorldPos(slotIndex: number): { x: number; y: number } {
    const [lx, ly] = this.turretLocalOffset(slotIndex);
    const c = Math.cos(this.hullAngle);
    const s = Math.sin(this.hullAngle);
    return { x: this.hullX + lx * c - ly * s, y: this.hullY + lx * s + ly * c };
  }

  private resetVehicle(): void {
    this.hullX = 4;
    this.hullY = WORLD_H / 2;
    this.hullAngle = -Math.PI / 2;
    this.hullV = 0;
    this.hullOmega = 0;
    const maxHp = computeUnitSurvival(this.assembled).maxHullHp;
    if (!this.hullLife) this.hullLife = createHullLifeState(maxHp);
    else repairHull(this.hullLife, maxHp);
    this.hullRespawnAt = 0;
    this.enemyShells = [];
    this.platformAngle = this.hullAngle;
    this.platformOmega = 0;
    this.shells = [];
    this.resolveWallCollision();
    this.syncSurvivalPanel();
  }

  private initTargets(): void {
    const homes = [
      { x: 20.5, y: 3.8 },
      { x: 22, y: 8.5 },
      { x: 20, y: 13.2 },
    ];
    this.targets = homes.map((h, i) => ({
      id: i,
      homeX: h.x,
      homeY: h.y,
      x: h.x,
      y: h.y,
      hp: TARGET_MAX_HP,
      maxHp: TARGET_MAX_HP,
      respawnAt: 0,
    }));
  }

  private resetTargets(): void {
    for (const t of this.targets) {
      t.x = t.homeX;
      t.y = t.homeY;
      t.hp = t.maxHp;
      t.respawnAt = 0;
    }
  }

  private refillWeapons(): void {
    this.blueprint.slots.forEach((slot, i) => {
      const ts = this.turretSim[i];
      if (ts && slot.installed && slot.weaponId) {
        ts.ammo = resolveSlotFireControl(slot).magazineSize;
        ts.reloadLeft = 0;
        ts.cooldown = 0;
      }
    });
  }

  private resetStats(): void {
    this.stats = {
      shots: 0, hits: 0, fullPen: 0, partialPen: 0, blocked: 0, totalDamage: 0, kills: 0,
    };
    this.damageEvents = [];
    this.syncLiveReadouts();
  }

  private resolveWallCollision(): void {
    const dims = this.hullDimsGrids();
    const radius = Math.min(dims.len, dims.wid) * 0.48;
    for (const w of ARENA_WALLS) {
      const cx = clamp(this.hullX, w.x, w.x + w.w);
      const cy = clamp(this.hullY, w.y, w.y + w.h);
      const dx = this.hullX - cx;
      const dy = this.hullY - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < radius * radius) {
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          this.hullX += (dx / d) * (radius - d);
          this.hullY += (dy / d) * (radius - d);
        } else {
          // 圆心落入矩形内部时按最小穿透边推出
          const left = Math.abs(this.hullX - w.x);
          const right = Math.abs(w.x + w.w - this.hullX);
          const top = Math.abs(this.hullY - w.y);
          const bottom = Math.abs(w.y + w.h - this.hullY);
          const m = Math.min(left, right, top, bottom);
          if (m === left) this.hullX = w.x - radius;
          else if (m === right) this.hullX = w.x + w.w + radius;
          else if (m === top) this.hullY = w.y - radius;
          else this.hullY = w.y + w.h + radius;
        }
      }
    }
  }

  /* ───────────── 主循环与物理 ───────────── */

  private readonly tick = (now: number): void => {
    if (!this.active) return;
    try {
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);

      if (dt > 0) this.stepSimulation(dt);
      this.renderArena();

      this.liveUiAccum += dt;
      if (this.liveUiAccum >= 0.1) {
        this.liveUiAccum = 0;
        this.syncLiveReadouts();
        this.syncSurvivalPanel();
      }
    } finally {
      // 保底续帧：任何单次异常都不至于让主循环永久停摆
      if (this.active) this.rafId = requestAnimationFrame(this.tick);
    }
  };

  private stepSimulation(dt: number): void {
    this.simTime += dt;
    const u = this.assembled;
    const s = u.summary;

    if (this.hullLife.coreDestroyed) {
      // 核心已殉爆：车辆瘫痪，不接收移动与射击输入；倒计时结束后回出生点满血重生
      this.hullV = 0;
      this.hullOmega = 0;
      if (this.hullRespawnAt > 0 && this.simTime >= this.hullRespawnAt) {
        this.repairPlayer();
        this.lastBlastText = '底盘已在出生点自动修复并重新装填核心（满血复活）。';
        this.syncSurvivalPanel();
      }
    } else {
      // 1. 底盘线速度与转向（直接调用桥接后单位公式）
      const fwd = (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
      const turn = (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
      const maxFwd = Math.max(0, s.maxSpeed);
      const maxRev = 0.65 * maxFwd;
      const brakeAcc = Math.max(2, s.launchAcceleration) * 1.5;

      if (fwd > 0) {
        this.hullV += (this.hullV < 0 ? brakeAcc : u.hullAccelerationAt(this.hullV)) * dt;
      } else if (fwd < 0) {
        this.hullV -= (this.hullV > 0 ? brakeAcc : u.hullAccelerationAt(Math.abs(this.hullV))) * dt;
      } else {
        // 松开 W/S 立即刹停不滑行：只按 A/D 时底盘原地纯转动，绝不往前走
        this.hullV = 0;
      }
      this.hullV = clamp(this.hullV, -maxRev, maxFwd);

      if (turn !== 0) {
        let alpha = u.hullTurnAccelerationAt(Math.abs(this.hullOmega));
        if (this.hullOmega * turn < 0) alpha *= 1.5;
        this.hullOmega += turn * alpha * dt;
        this.hullOmega = clamp(this.hullOmega, -s.maxTurnSpeed, s.maxTurnSpeed);
      } else {
        this.hullOmega *= Math.exp(-8 * dt);
        if (Math.abs(this.hullOmega) < 1e-3) this.hullOmega = 0;
      }

      this.hullAngle += this.hullOmega * dt;
      if (this.hullV !== 0) {
        this.hullX += Math.cos(this.hullAngle) * this.hullV * dt;
        this.hullY += Math.sin(this.hullAngle) * this.hullV * dt;
      }
      this.resolveWallCollision();

      // 2. 全部炮塔共用的转动平台转向（所有炮塔固定在平台上一同回转，共用一个平台转角）
      const leadSlot = u.slots.find((slot) => slot.installed && this.turretSim[slot.index]);
      if (leadSlot) {
        // 瞄准基准取首个已装炮塔的安装座（安装座固定在平台上，随平台转角绕平台中心公转）
        const pp = this.turretWorldPos(leadSlot.index);
        const targetAngle = this.hasMouseAim
          ? Math.atan2(this.mouseGridY - pp.y, this.mouseGridX - pp.x)
          : this.hullAngle;
        const err = wrapAngle(targetAngle - this.platformAngle);
        const wMax = u.platform.maxTurnSpeed;
        if (wMax > 0) {
          const acc = Math.max(0, u.platform.turnAccelerationAt(Math.abs(this.platformOmega)));
          const desiredOmega = clamp(err * 3.5, -wMax, wMax);
          const diff = desiredOmega - this.platformOmega;
          const step = acc * dt;
          this.platformOmega = Math.abs(diff) <= step ? desiredOmega : this.platformOmega + Math.sign(diff) * step;
          this.platformOmega = clamp(this.platformOmega, -wMax, wMax);
          this.platformAngle = wrapAngle(this.platformAngle + this.platformOmega * dt);
        } else {
          this.platformOmega = 0;
        }
      }

      // 3. 各炮塔武器射击装填（全部炮塔沿共用平台朝向开火）
      for (const slot of u.slots) {
        const ts = this.turretSim[slot.index];
        if (!ts || !slot.installed) continue;

        const fp = slot.firepower;
        if (!fp) continue;
        const w = fp.weapon;
        if (ts.reloadLeft > 0) {
          ts.reloadLeft -= dt;
          if (ts.reloadLeft <= 0) {
            ts.reloadLeft = 0;
            ts.ammo = w.magazineSize;
            ts.cooldown = 0;
          }
        } else if (ts.cooldown > 0) {
          ts.cooldown = Math.max(0, ts.cooldown - dt);
        }

        if ((this.fireHeld || this.keys.has('Space')) && ts.reloadLeft <= 0 && ts.cooldown <= 0 && ts.ammo > 0) {
          const pos = this.turretWorldPos(slot.index);
          const sizeScale = getTurretSlotPlacement(
            slot.index,
            getChassisSlotCount(this.blueprint.profile),
            this.hullDimsGrids().len,
            this.hullDimsGrids().wid,
          ).sizeScale;
          const barrelG = (0.62 + 0.14 * Math.min(w.mass, 6)) * sizeScale;
          const spreadRad = (Math.random() * 2 - 1) * ((w.spreadDeg * Math.PI) / 180);
          const shotAngle = this.platformAngle + spreadRad;
          const mx = pos.x + Math.cos(this.platformAngle) * barrelG;
          const my = pos.y + Math.sin(this.platformAngle) * barrelG;
          const v0 = w.muzzleVelocity;
          this.shells.push({
            slotIndex: slot.index,
            x: mx,
            y: my,
            vx: Math.cos(shotAngle) * v0,
            vy: Math.sin(shotAngle) * v0,
            traveled: 0,
            maxDistance: maxFlightDistance(w),
            color: weaponAccentColor(w.id),
          });
          this.stats.shots += 1;
          ts.ammo -= 1;
          if (ts.ammo <= 0) ts.reloadLeft = w.reloadTime;
          else ts.cooldown = w.fireInterval;

          this.sparks.push({ x: mx, y: my, age: 0, life: 0.09, color: '#fef08a', size: 5 });
        }
      }

      // 敌方靶车还击（默认关闭，开启后向玩家发射直线炮弹）
      this.stepEnemyRetaliation(dt);
    }

    this.stepShells(dt);
    this.stepEnemyShells(dt);

    // 3. 靶车重生与粒子清理
    for (const t of this.targets) {
      if (t.hp <= 0 && this.simTime >= t.respawnAt) {
        t.hp = t.maxHp;
        t.x = t.homeX;
        t.y = t.homeY;
      }
    }
    this.floats = this.floats.filter((f) => (f.age += dt) < f.life);
    this.sparks = this.sparks.filter((sp) => (sp.age += dt) < sp.life);
    this.blastWaves = this.blastWaves.filter((b) => (b.age += dt) < b.life);
    const cutoff = this.simTime - 5;
    while (this.damageEvents.length > 0 && (this.damageEvents[0]?.t ?? 0) < cutoff) {
      this.damageEvents.shift();
    }
  }

  private stepShells(dt: number): void {
    const targetDef = armorDefense(this.targetArmorThickness);
    const targetRadius = 0.85;

    for (let i = this.shells.length - 1; i >= 0; i -= 1) {
      const sh = this.shells[i];
      if (!sh) continue;
      const nx = sh.x + sh.vx * dt;
      const ny = sh.y + sh.vy * dt;
      const segLen = Math.hypot(nx - sh.x, ny - sh.y);

      let bestT = 1;
      let hitWall = false;
      let hitTarget: TargetDummy | null = null;

      for (const w of ARENA_WALLS) {
        const t = segmentRectT(sh.x, sh.y, nx, ny, w);
        if (t !== null && t <= bestT) {
          bestT = t;
          hitWall = true;
          hitTarget = null;
        }
      }

      if (!hitWall || bestT < 1) {
        for (const target of this.targets) {
          if (target.hp <= 0) continue;
          const t = segmentCircleT(sh.x, sh.y, nx, ny, target.x, target.y, targetRadius);
          if (t !== null && (!hitWall ? t <= bestT : t < bestT)) {
            bestT = t;
            hitTarget = target;
            hitWall = false;
          }
        }
      }

      if (hitWall) {
        // 撞墙立即销毁：绝不产生反弹速度，不生成二次飞行弹丸
        this.sparks.push({
          x: sh.x + (nx - sh.x) * bestT,
          y: sh.y + (ny - sh.y) * bestT,
          age: 0, life: 0.18, color: '#94a3b8', size: 4,
        });
        this.shells.splice(i, 1);
        continue;
      }

      if (hitTarget) {
        const hx = sh.x + (nx - sh.x) * bestT;
        const hy = sh.y + (ny - sh.y) * bestT;
        const distAtHit = sh.traveled + bestT * segLen;
        const res = this.assembled.evaluateSlotFire(sh.slotIndex, targetDef, distAtHit);
        if (res && res.active) {
          if (res.damage > 0) {
            hitTarget.hp = Math.max(0, hitTarget.hp - res.damage);
            this.stats.hits += 1;
            if (res.penetrated) this.stats.fullPen += 1;
            else this.stats.partialPen += 1;
            this.stats.totalDamage += res.damage;
            this.damageEvents.push({ t: this.simTime, amount: res.damage });
            this.floats.push({
              x: hx, y: hy - 0.3,
              text: `-${Math.round(res.damage)}`,
              color: res.penetrated ? '#34d399' : '#fbbf24',
              age: 0, life: 0.85, big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.22, color: sh.color, size: 7 });
          } else {
            this.stats.hits += 1;
            this.stats.blocked += 1;
            this.floats.push({
              x: hx, y: hy - 0.3, text: '未击穿', color: '#94a3b8', age: 0, life: 0.75, big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.18, color: '#cbd5e1', size: 4 });
          }

          if (hitTarget.hp <= 0) {
            hitTarget.respawnAt = this.simTime + 2.5;
            this.stats.kills += 1;
            this.floats.push({
              x: hitTarget.x, y: hitTarget.y - 1,
              text: '击毁!', color: '#fb7185', age: 0, life: 1.2, big: true,
            });
          }
        }
        // 命中目标后弹丸即被消耗，不反弹
        this.shells.splice(i, 1);
        continue;
      }

      sh.x = nx;
      sh.y = ny;
      sh.traveled += segLen;
      if (sh.traveled >= sh.maxDistance) this.shells.splice(i, 1);
    }
  }

  private repairPlayer(): void {
    this.resetVehicle();
    this.refillWeapons();
    this.lastBlastText = '底盘已修理回满血、核心恢复运转，弹药已补满。';
    this.syncSurvivalPanel();
  }

  /** 核心被摧毁后的统一殉爆处理：范围动画 + 对范围内存活靶车结算范围伤害 */
  private triggerCoreExplosion(): void {
    if (!this.hullLife.coreDestroyed) {
      applyDamageToHull(this.hullLife, this.hullLife.maxHp + 1);
    }
    this.hullV = 0;
    this.hullOmega = 0;
    this.fireHeld = false;
    this.hullRespawnAt = this.simTime + 3.0;

    const targetDef = armorDefense(this.targetArmorThickness);
    const surv = computeUnitSurvival(this.assembled, targetDef);

    // 爆炸冲击波视觉与火花（纯视觉表现，伤害下面统一由公式结算）
    this.blastWaves.push({ x: this.hullX, y: this.hullY, radius: surv.blastRadius, age: 0, life: 0.85 });
    for (let i = 0; i < 36; i += 1) {
      const a = (i / 36) * Math.PI * 2 + Math.random() * 0.2;
      const dist = surv.blastRadius * (0.3 + Math.random() * 0.65);
      this.sparks.push({
        x: this.hullX + Math.cos(a) * dist,
        y: this.hullY + Math.sin(a) * dist,
        age: 0,
        life: 0.45 + Math.random() * 0.35,
        color: i % 2 === 0 ? '#fb923c' : '#fbbf24',
        size: 7 + Math.random() * 5,
      });
    }
    this.floats.push({
      x: this.hullX, y: this.hullY - 1.6,
      text: '核心殉爆!', color: '#fb7185', age: 0, life: 1.4, big: true,
    });

    const aliveTargets = this.targets.filter((t) => t.hp > 0);
    const outcome = resolveCoreExplosion(
      this.assembled,
      { x: this.hullX, y: this.hullY },
      aliveTargets.map((t) => ({
        id: t.id,
        x: t.x,
        y: t.y,
        defense: targetDef,
        hp: t.hp,
      })),
    );

    let hitCount = 0;
    let totalDmg = 0;
    let killCount = 0;
    for (const r of outcome.results) {
      const t = this.targets.find((item) => item.id === r.id);
      if (!t) continue;
      t.hp = r.hpAfter;
      if (r.inRange && r.damage > 0) {
        hitCount += 1;
        totalDmg += r.damage;
        this.floats.push({
          x: t.x, y: t.y - 0.8,
          text: `殉爆 -${Math.round(r.damage)}`,
          color: r.defenseMultiplier >= 1 ? '#fb7185' : '#fbbf24',
          age: 0, life: 1.2, big: true,
        });
      }
      if (r.destroyed) {
        killCount += 1;
        t.respawnAt = this.simTime + 2.5;
        this.floats.push({
          x: t.x, y: t.y - 1.6,
          text: '殉爆摧毁!', color: '#fb7185', age: 0, life: 1.3, big: true,
        });
      }
    }

    this.lastBlastText =
      `核心殉爆：能量 ${surv.coreEnergy.toFixed(1)}EU · 半径 ${surv.blastRadius.toFixed(2)}格（核心基准 ${surv.coreOnlyBlastRadius.toFixed(2)} + 炮伤加成 ${surv.turretBonusRadius.toFixed(2)}）` +
      ` · 波及 ${hitCount} 台靶车，总伤害 ${Math.round(totalDmg)}、摧毁 ${killCount} 台 · 3 秒后自动修复重生`;
    this.syncSurvivalPanel();
  }

  private stepEnemyRetaliation(dt: number): void {
    if (!this.enemyRetaliation || this.hullLife.coreDestroyed) return;
    const w = WEAPON_CATALOG[this.enemyWeaponKind];
    while (this.enemyCooldowns.length < this.targets.length) this.enemyCooldowns.push(0.2);
    const interval = w.magazineSize > 1 ? 0.55 : Math.max(0.4, w.fireInterval);

    this.targets.forEach((t, i) => {
      if (t.hp <= 0) return;
      const nextCool = (this.enemyCooldowns[i] ?? 0) - dt;
      if (nextCool > 0) {
        this.enemyCooldowns[i] = nextCool;
        return;
      }
      this.enemyCooldowns[i] = interval;
      const dx = this.hullX - t.x;
      const dy = this.hullY - t.y;
      const baseAngle = Math.atan2(dy, dx);
      const spread = ((Math.random() * 2 - 1) * (w.spreadDeg * 0.4 * Math.PI)) / 180;
      const angle = baseAngle + spread;
      const v0 = w.muzzleVelocity;
      this.enemyShells.push({
        x: t.x + Math.cos(angle) * 0.9,
        y: t.y + Math.sin(angle) * 0.9,
        vx: Math.cos(angle) * v0,
        vy: Math.sin(angle) * v0,
        traveled: 0,
        maxDistance: maxFlightDistance(w),
        weapon: w,
      });
    });
  }

  /** 敌方炮弹：严格直线匀速飞行、撞墙即销毁；命中玩家车体按 frontDefense 结算并扣独立血条 */
  private stepEnemyShells(dt: number): void {
    const hullR = Math.min(this.hullDimsGrids().len, this.hullDimsGrids().wid) * 0.48;

    for (let i = this.enemyShells.length - 1; i >= 0; i -= 1) {
      const sh = this.enemyShells[i];
      if (!sh) continue;
      const nx = sh.x + sh.vx * dt;
      const ny = sh.y + sh.vy * dt;
      const segLen = Math.hypot(nx - sh.x, ny - sh.y);

      let bestT = 1;
      let hitWall = false;
      for (const w of ARENA_WALLS) {
        const t = segmentRectT(sh.x, sh.y, nx, ny, w);
        if (t !== null && t <= bestT) {
          bestT = t;
          hitWall = true;
        }
      }

      if (hitWall) {
        this.sparks.push({
          x: sh.x + (nx - sh.x) * bestT,
          y: sh.y + (ny - sh.y) * bestT,
          age: 0, life: 0.18, color: '#94a3b8', size: 4,
        });
        this.enemyShells.splice(i, 1);
        continue;
      }

      if (!this.hullLife.coreDestroyed) {
        const t = segmentCircleT(sh.x, sh.y, nx, ny, this.hullX, this.hullY, hullR);
        if (t !== null && t <= bestT) {
          const hx = sh.x + (nx - sh.x) * t;
          const hy = sh.y + (ny - sh.y) * t;
          const distAtHit = sh.traveled + t * segLen;
          const out = applyWeaponHitToHull(
            this.hullLife,
            sh.weapon,
            this.assembled.summary.frontDefense,
            distAtHit,
          );
          if (out.hit.damage > 0) {
            this.floats.push({
              x: hx, y: hy - 0.6,
              text: `-${Math.round(out.damageTaken)}`,
              color: out.hit.penetrated ? '#fb7185' : '#fbbf24',
              age: 0, life: 0.85, big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.2, color: '#fb7185', size: 7 });
          } else {
            this.floats.push({
              x: hx, y: hy - 0.6, text: '未击穿', color: '#94a3b8', age: 0, life: 0.75, big: false,
            });
            this.sparks.push({ x: hx, y: hy, age: 0, life: 0.16, color: '#cbd5e1', size: 4 });
          }
          this.enemyShells.splice(i, 1);
          if (out.coreDestroyedNow) this.triggerCoreExplosion();
          continue;
        }
      }

      sh.x = nx;
      sh.y = ny;
      sh.traveled += segLen;
      if (sh.traveled >= sh.maxDistance) this.enemyShells.splice(i, 1);
    }
  }

  private syncSurvivalPanel(): void {
    if (!this.hullLife) return;
    const life = this.hullLife;
    const targetDef = armorDefense(this.targetArmorThickness);
    const surv = computeUnitSurvival(this.assembled, targetDef);
    const ratio = life.maxHp > 0 ? clamp(life.hp / life.maxHp, 0, 1) : 0;

    const setText = (id: string, text: string) => {
      const el = this.root.querySelector<HTMLElement>(`#${id}`);
      if (el) el.textContent = text;
    };

    const fill = this.root.querySelector<HTMLElement>('#up-hull-hp-fill');
    if (fill) {
      fill.style.width = `${(life.coreDestroyed ? 0 : ratio) * 100}%`;
      fill.style.background = life.coreDestroyed
        ? '#7f1d1d'
        : ratio > 0.5
          ? 'var(--emerald)'
          : ratio > 0.25
            ? 'var(--amber)'
            : 'var(--rose)';
    }

    setText(
      'up-hull-hp-label',
      life.coreDestroyed
        ? 'HP 0（核心已损毁）'
        : `HP ${Math.ceil(life.hp)} / ${Math.round(life.maxHp)}（${Math.round(ratio * 100)}%）`,
    );
    setText('up-hull-def-label', `抗穿防御 ${Math.round(surv.hullDefense)} DEF`);

    const badge = this.root.querySelector<HTMLElement>('#up-core-state-badge');
    if (badge) {
      const left = Math.max(0, this.hullRespawnAt - this.simTime);
      badge.textContent = life.coreDestroyed ? `核心已爆炸 · ${left.toFixed(1)}s 后重生` : '● 核心运转正常';
      badge.style.color = life.coreDestroyed ? 'var(--rose)' : 'var(--emerald)';
    }

    const stats = this.root.querySelector<HTMLElement>('#up-blast-stats');
    if (stats) {
      stats.innerHTML = `
        <div>核心能量 E(x)：<b style="color:var(--cyan)">${surv.coreEnergy.toFixed(1)}</b> EU ｜ 当前车体规模 S：${(this.blueprint.areaScale ?? (this.blueprint.profile === 'armored-car' ? 0.8 : this.blueprint.profile === 'medium-tank' ? 1.2 : this.blueprint.profile === 'heavy-tank' ? 1.5 : 1)).toFixed(2)}（决定血条上限）</div>
        <div>爆炸范围：<b style="color:var(--amber)">${surv.blastRadius.toFixed(2)}</b> 格 = 核心能量基础 ${surv.coreOnlyBlastRadius.toFixed(2)} + 炮台殉爆加成 ${surv.turretBonusRadius.toFixed(2)}</div>
        <div>计入炮台伤害：已装武器单发合计 <b>${surv.turretDamageSum.toFixed(0)}</b>（加权穿深 ${surv.turretPenetrationWeighted.toFixed(0)}）｜ 爆心基础伤害 ${surv.centerRawDamage.toFixed(0)} · 爆炸破甲穿深 ${surv.blastPenetration.toFixed(0)}</div>
        <div>对当前靶甲（${Math.round(targetDef)} DEF）爆心预计伤害：<b style="color:var(--rose)">${surv.referenceCenterDamage.toFixed(0)}</b>（随距离衰减，出圈为 0）</div>
      `;
    }

    const retBtn = this.root.querySelector<HTMLButtonElement>('#up-retaliation-btn');
    if (retBtn) {
      retBtn.textContent = `敌方靶车还击：${this.enemyRetaliation ? '开' : '关'}`;
      retBtn.classList.toggle('active', this.enemyRetaliation);
      retBtn.style.borderColor = this.enemyRetaliation ? 'var(--cyan)' : '';
      retBtn.style.color = this.enemyRetaliation ? 'var(--cyan)' : '';
    }
    const prevBtn = this.root.querySelector<HTMLButtonElement>('#up-blast-preview-btn');
    if (prevBtn) {
      prevBtn.textContent = `爆炸范围圈：${this.showBlastPreview ? '开' : '关'}`;
      prevBtn.classList.toggle('active', this.showBlastPreview);
    }

    const sel = this.root.querySelector<HTMLSelectElement>('#up-enemy-weapon');
    if (sel && document.activeElement !== sel) sel.value = this.enemyWeaponKind;

    const logEl = this.root.querySelector<HTMLElement>('#up-blast-log');
    if (logEl) {
      logEl.textContent = this.lastBlastText || '提示：把坦克开到右侧靶车附近再引爆核心，可实测爆炸范围伤害。';
    }
  }

  private syncLiveReadouts(): void {
    const sumRecent = this.damageEvents.reduce((acc, e) => acc + e.amount, 0);
    const dps5 = sumRecent / 5;
    const tel = this.root.querySelector<HTMLElement>('#up-telemetry');
    if (tel) {
      tel.innerHTML = `
        <div class="up-row" style="gap:14px; font-family:var(--mono); font-size:11.5px">
          <span>车速 <b style="color:var(--cyan)">${this.hullV.toFixed(2)}</b> 格/s</span>
          <span>近5秒实测DPS <b style="color:var(--emerald)">${dps5.toFixed(0)}</b></span>
          <span>累计伤害 <b>${this.stats.totalDamage.toFixed(0)}</b></span>
          <span>击毁 <b style="color:var(--rose)">${this.stats.kills}</b></span>
          <span>发射 ${this.stats.shots} / 命中 ${this.stats.hits}（满穿 ${this.stats.fullPen} · 半穿 ${this.stats.partialPen} · 未穿 ${this.stats.blocked}）</span>
        </div>
      `;
    }

    const wrap = this.root.querySelector<HTMLElement>('#up-weapon-status');
    if (!wrap) return;
    const rows = this.assembled.slots.map((slot) => {
      if (!slot.installed || !slot.firepower) {
        return `<div class="up-hint-text">${escapeHtml(slot.label)}：未装武器（无射击）</div>`;
      }
      const ts = this.turretSim[slot.index];
      const w = slot.firepower.weapon;
      const reloading = ts ? ts.reloadLeft > 0 : false;
      const pct = reloading
        ? clamp(1 - (ts?.reloadLeft ?? 0) / Math.max(0.01, w.reloadTime), 0, 1) * 100
        : 100;
      const statusText = reloading
        ? `装填中 ${(ts?.reloadLeft ?? 0).toFixed(2)}s`
        : w.magazineSize > 1
          ? `弹链 ${ts?.ammo ?? 0}/${w.magazineSize}${(ts?.cooldown ?? 0) > 0 ? ' · 射击间隔中' : ' · 可射击'}`
          : '就绪可发射';
      return `
        <div>
          <div class="up-row" style="justify-content:space-between; font-size:11px">
            <span>${escapeHtml(slot.label)} · <b style="color:${weaponAccentColor(w.id)}">${w.name}</b></span>
            <span style="font-family:var(--mono); color:${reloading ? 'var(--amber)' : 'var(--emerald)'}">${statusText}</span>
          </div>
          <div style="height:4px; background:rgba(148,163,184,0.12); border-radius:99px; margin-top:4px; overflow:hidden">
            <div style="height:100%; width:${pct.toFixed(1)}%; background:${reloading ? 'var(--amber)' : weaponAccentColor(w.id)}"></div>
          </div>
        </div>
      `;
    });
    wrap.innerHTML = rows.join('');
  }

  /* ───────────── 画布绘制（纯几何调试显示） ───────────── */

  private renderArena(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, ARENA_W, ARENA_H);
    ctx.fillStyle = '#070d18';
    ctx.fillRect(0, 0, ARENA_W, ARENA_H);

    // 网格
    ctx.strokeStyle = 'rgba(148,163,184,0.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 1; gx < WORLD_W; gx += 1) {
      ctx.moveTo(gx * CELL, 0);
      ctx.lineTo(gx * CELL, ARENA_H);
    }
    for (let gy = 1; gy < WORLD_H; gy += 1) {
      ctx.moveTo(0, gy * CELL);
      ctx.lineTo(WORLD_W * CELL, gy * CELL);
    }
    ctx.stroke();

    // 墙体
    for (const w of ARENA_WALLS) {
      ctx.fillStyle = '#162235';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.5;
      ctx.fillRect(w.x * CELL, w.y * CELL, w.w * CELL, w.h * CELL);
      ctx.strokeRect(w.x * CELL, w.y * CELL, w.w * CELL, w.h * CELL);
    }

    const targetDef = Math.round(armorDefense(this.targetArmorThickness));

    // 靶车
    for (const t of this.targets) {
      const px = t.x * CELL;
      const py = t.y * CELL;
      if (t.hp <= 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251,113,133,0.5)';
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(px, py, 26, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fb7185';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`重生 ${Math.max(0, t.respawnAt - this.simTime).toFixed(1)}s`, px, py + 4);
        ctx.restore();
        continue;
      }

      // 车体与朝向玩家的简单炮塔（纯几何块）
      ctx.save();
      ctx.translate(px, py);
      ctx.fillStyle = '#334155';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-30, -22, 60, 44, 6);
      ctx.fill();
      ctx.stroke();
      const aimToPlayer = Math.atan2(this.hullY - t.y, this.hullX - t.x);
      ctx.rotate(aimToPlayer);
      ctx.fillStyle = '#475569';
      ctx.fillRect(0, -3, 28, 6);
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // 血条与防御标签
      const ratio = clamp(t.hp / t.maxHp, 0, 1);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(px - 34, py - 40, 68, 7);
      ctx.fillStyle = ratio > 0.5 ? '#34d399' : ratio > 0.25 ? '#fbbf24' : '#fb7185';
      ctx.fillRect(px - 33, py - 39, 66 * ratio, 5);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`HP ${Math.ceil(t.hp)} · DEF ${targetDef}`, px, py - 45);
    }

    // 炮弹（直线曳光）
    for (const sh of this.shells) {
      const len = Math.hypot(sh.vx, sh.vy);
      const ux = len > 0 ? sh.vx / len : 1;
      const uy = len > 0 ? sh.vy / len : 0;
      const x = sh.x * CELL;
      const y = sh.y * CELL;
      ctx.strokeStyle = sh.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x - ux * 14, y - uy * 14);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 核心殉爆范围预览虚线圈（实时随核心能量与炮台伤害变化）
    if (this.showBlastPreview && !this.hullLife.coreDestroyed) {
      const survPreview = computeUnitSurvival(this.assembled, armorDefense(this.targetArmorThickness));
      const rPx = survPreview.blastRadius * CELL;
      const cx = this.hullX * CELL, cy = this.hullY * CELL;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251,191,36,0.035)';
      ctx.fill();
      ctx.setLineDash([7, 6]);
      ctx.strokeStyle = 'rgba(251,191,36,0.38)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(251,191,36,0.65)';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`殉爆半径 ${survPreview.blastRadius.toFixed(2)}格`, cx, cy - rPx - 5);
      ctx.restore();
    }

    // 敌方直线炮弹（橙红色曳光，与我方区分）
    for (const sh of this.enemyShells) {
      const len = Math.hypot(sh.vx, sh.vy);
      const ux = len > 0 ? sh.vx / len : 1;
      const uy = len > 0 ? sh.vy / len : 0;
      const x = sh.x * CELL, y = sh.y * CELL;
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(x - ux * 13, y - uy * 13);
      ctx.lineTo(x, y);
      ctx.stroke();
    }

    if (!this.hullLife.coreDestroyed) {
    // 玩家底盘（简洁几何车体，不绘制美术贴图）
    const dims = this.hullDimsGrids();
    const lenPx = dims.len * CELL;
    const widPx = dims.wid * CELL;
    const nativeCount = getChassisSlotCount(this.blueprint.profile);
    ctx.save();
    ctx.translate(this.hullX * CELL, this.hullY * CELL);
    ctx.rotate(this.hullAngle);

    if (this.blueprint.profile === 'armored-car') {
      ctx.fillStyle = '#111827';
      ctx.strokeStyle = '#475569';
      for (const sx of [-lenPx * 0.3, lenPx * 0.3]) {
        for (const sy of [-widPx * 0.52, widPx * 0.36]) {
          ctx.fillRect(sx - 12, sy, 24, widPx * 0.16);
          ctx.strokeRect(sx - 12, sy, 24, widPx * 0.16);
        }
      }
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#475569';
      ctx.fillRect(-lenPx * 0.5, -widPx * 0.52, lenPx, widPx * 0.2);
      ctx.strokeRect(-lenPx * 0.5, -widPx * 0.52, lenPx, widPx * 0.2);
      ctx.fillRect(-lenPx * 0.5, widPx * 0.32, lenPx, widPx * 0.2);
      ctx.strokeRect(-lenPx * 0.5, widPx * 0.32, lenPx, widPx * 0.2);
    }

    ctx.fillStyle = this.assembled.compatible ? '#1e3a5f' : '#3b2538';
    ctx.strokeStyle = this.assembled.compatible ? '#38bdf8' : '#fb7185';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-lenPx * 0.46, -widPx * 0.38, lenPx * 0.92, widPx * 0.76, 8);
    ctx.fill();
    ctx.stroke();

    // 车头方向条
    ctx.fillStyle = 'rgba(56,189,248,0.75)';
    ctx.fillRect(lenPx * 0.34, -widPx * 0.24, 4, widPx * 0.48);

    // 全部炮塔共用的转动平台：平台圆盘 + 朝向标记 + 固定在平台上的炮塔安装座（随平台整体回转）
    const platformRel = this.platformRelAngle();
    const pf = getTurretPlatformPlacement(nativeCount, lenPx, widPx);
    ctx.save();
    ctx.translate(pf.x, pf.y);
    ctx.rotate(platformRel);
    ctx.beginPath();
    ctx.arc(0, 0, pf.radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56,189,248,0.06)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56,189,248,0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    // 平台朝向箭头（随平台一起转，平台转多少度全部炮塔就转多少度）
    ctx.beginPath();
    ctx.moveTo(pf.radius, 0);
    ctx.lineTo(pf.radius - 10, -5);
    ctx.lineTo(pf.radius - 10, 5);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56,189,248,0.9)';
    ctx.fill();

    // 炮塔安装座座圈（固定在平台上，随平台绕平台中心公转；空置也可见）
    for (let i = 0; i < nativeCount; i += 1) {
      const p = getTurretSlotPlacement(i, nativeCount, lenPx, widPx);
      const lx = p.x - pf.x;
      const ly = p.y - pf.y;
      const ringR = Math.min(widPx * 0.2, 25) * p.sizeScale;
      ctx.beginPath();
      ctx.arc(lx, ly, ringR, 0, Math.PI * 2);
      ctx.fillStyle = '#0c1626';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = i === 0 ? '#38bdf8' : '#94a3b8';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(lx, ly, ringR * 0.62, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(148,163,184,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 接口螺栓点
      for (let k = 0; k < 6; k += 1) {
        const a = (k / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(lx + Math.cos(a) * ringR * 0.82, ly + Math.sin(a) * ringR * 0.82, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = '#94a3b8';
        ctx.fill();
      }

      const slotInstalled = this.assembled.slots.find((s) => s.index === i)?.installed ?? false;
      if (!slotInstalled) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(i === 0 ? '主' : '副', lx, ly);
      }
    }
    ctx.restore();
    ctx.restore();

    // 玩家各炮塔（全部炮塔固定在共用转动平台上：同一平台转角一起回转，炮塔与炮管尺寸随接口规格一大一小缩放）
    for (const slot of this.assembled.slots) {
      if (!slot.installed) continue;
      const pos = this.turretWorldPos(slot.index);
      const ts = this.turretSim[slot.index];
      if (!ts) continue;
      const placement = getTurretSlotPlacement(slot.index, nativeCount, lenPx, widPx);
      const sizeScale = placement.sizeScale;
      const px = pos.x * CELL;
      const py = pos.y * CELL;
      const wId = slot.firepower?.weapon.id ?? null;
      const accent = weaponAccentColor(wId);
      const r = clamp(13 + 3.4 * Math.sqrt(Math.max(0, slot.turretMass)), 14, 27) * sizeScale;
      const barrelG = (slot.firepower ? 0.62 + 0.14 * Math.min(slot.firepower.weapon.mass, 6) : 0) * sizeScale;
      const barrelPx = barrelG * CELL;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(this.platformAngle);

      if (slot.firepower && barrelPx > r) {
        ctx.fillStyle = '#cbd5e1';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.2;
        if (wId === 'machine-gun') {
          // 双联细枪管
          ctx.fillRect(r - 3, -4.5, barrelPx - r + 3, 3);
          ctx.fillRect(r - 3, 1.5, barrelPx - r + 3, 3);
          ctx.strokeRect(r - 3, -4.5, barrelPx - r + 3, 9);
        } else if (wId === 'heavy-cannon') {
          // 粗管 + 制退器
          ctx.fillRect(r - 3, -4.5, barrelPx - r + 3, 9);
          ctx.strokeRect(r - 3, -4.5, barrelPx - r + 3, 9);
          ctx.fillRect(barrelPx - 6, -7, 9, 14);
          ctx.strokeRect(barrelPx - 6, -7, 9, 14);
        } else {
          const bw = wId === 'standard-cannon' ? 5.5 : 4.2;
          ctx.fillRect(r - 3, -bw / 2, barrelPx - r + 3, bw);
          ctx.strokeRect(r - 3, -bw / 2, barrelPx - r + 3, bw);
          if (wId === 'standard-cannon') {
            ctx.fillRect(r + (barrelPx - r) * 0.45, -bw / 2 - 2.5, 8, bw + 5);
          }
        }
      }

      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = slot.overflow ? '#fb7185' : accent;
      if (slot.overflow) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // 装填进度环
      const w = slot.firepower?.weapon;
      if (w && ts.reloadLeft > 0) {
        const p = clamp(1 - ts.reloadLeft / Math.max(0.01, w.reloadTime), 0, 1);
        ctx.beginPath();
        ctx.arc(0, 0, r + 4, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      ctx.fillStyle = '#e2e8f0';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(slot.index + 1), 0, 0.5);
      ctx.restore();
    }
    } else {
      // 核心已殉爆：画残骸虚线轮廓与重生倒计时（期间不可驾驶与射击）
      const rx = this.hullX * CELL, ry = this.hullY * CELL;
      ctx.save();
      ctx.strokeStyle = 'rgba(251,113,133,0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(rx, ry, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(rx - 14, ry - 14);
      ctx.lineTo(rx + 14, ry + 14);
      ctx.moveTo(rx + 14, ry - 14);
      ctx.lineTo(rx - 14, ry + 14);
      ctx.stroke();
      ctx.fillStyle = '#fb7185';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`核心损毁 · ${Math.max(0, this.hullRespawnAt - this.simTime).toFixed(1)}s`, rx, ry - 36);
      ctx.restore();
    }

    // 核心爆炸冲击波圆环（扩散半径取自公式 blastRadius）
    for (const b of this.blastWaves) {
      const p = clamp(b.age / b.life, 0, 1);
      const spread = Math.sqrt(Math.min(1, p * 1.9));
      const rPx = b.radius * CELL * spread;
      ctx.save();
      ctx.beginPath();
      ctx.arc(b.x * CELL, b.y * CELL, rPx, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(251,146,60,${(0.22 * (1 - p)).toFixed(3)})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(251,191,36,${(0.95 * (1 - p)).toFixed(3)})`;
      ctx.lineWidth = 6 * (1 - p) + 1;
      ctx.stroke();
      ctx.restore();
    }

    // 玩家底盘独立血条（始终绘制在车头屏幕上方，不随车体旋转）
    {
      const hpBarWidPx = this.hullDimsGrids().wid * CELL;
      const px = this.hullX * CELL;
      const py = this.hullY * CELL - hpBarWidPx * 0.5 - 34;
      const barW = 92, barH = 8;
      const ratio = this.hullLife.maxHp > 0 ? clamp(this.hullLife.hp / this.hullLife.maxHp, 0, 1) : 0;
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(px - barW / 2 - 1, py - 1, barW + 2, barH + 2);
      ctx.fillStyle = this.hullLife.coreDestroyed
        ? '#7f1d1d'
        : ratio > 0.5
          ? '#34d399'
          : ratio > 0.25
            ? '#fbbf24'
            : '#fb7185';
      ctx.fillRect(px - barW / 2, py, barW * (this.hullLife.coreDestroyed ? 0 : ratio), barH);
      ctx.fillStyle = this.hullLife.coreDestroyed ? '#fb7185' : '#e2e8f0';
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(
        this.hullLife.coreDestroyed ? '核心已爆炸' : `HP ${Math.ceil(this.hullLife.hp)}/${Math.round(this.hullLife.maxHp)}`,
        px,
        py - 4,
      );
    }

    // 粒子与飘字
    for (const sp of this.sparks) {
      const a = clamp(1 - sp.age / sp.life, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x * CELL, sp.y * CELL, sp.size * (0.5 + a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const f of this.floats) {
      const a = clamp(1 - f.age / f.life, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = f.color;
      ctx.font = f.big ? 'bold 18px sans-serif' : 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(f.text, f.x * CELL, (f.y - f.age * 1.2) * CELL);
    }
    ctx.globalAlpha = 1;

    // 准星
    const mx = this.mouseGridX * CELL;
    const my = this.mouseGridY * CELL;
    ctx.strokeStyle = 'rgba(56,189,248,0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(mx, my, 9, 0, Math.PI * 2);
    ctx.moveTo(mx - 14, my);
    ctx.lineTo(mx + 14, my);
    ctx.moveTo(mx, my - 14);
    ctx.lineTo(mx, my + 14);
    ctx.stroke();
  }

  /* ───────────── 浏览器内组装自检（无 Node API） ───────────── */

  private runSelfTest(): void {
    const outEl = this.root.querySelector<HTMLElement>('#up-selftest-out');
    if (!outEl) return;
    const logs: string[] = [];
    let passed = 0;
    let failed = 0;

    const check = (name: string, cond: boolean) => {
      if (cond) {
        passed += 1;
        logs.push(`✔ ${name}`);
      } else {
        failed += 1;
        logs.push(`✖ ${name}`);
      }
    };

    try {
      for (const p of ['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'] as ChassisProfileId[]) {
        const u = assembleUnit(createDefaultUnitBlueprint(p));
        check(`${PROFILE_LABELS[p]}默认组装合规且总重>裸车重`, u.compatible && u.summary.totalCombatWeight > u.summary.hullWeight);
      }

      const over = createDefaultUnitBlueprint('armored-car', '测试超重');
      over.slots = [createSlotAssembly('heavy-cannon')];
      check('装甲车挂超重炮塔不删配置且标记不兼容', !assembleUnit(over).compatible && over.slots[0].weaponId === 'heavy-cannon');

      const emptyBp = createDefaultUnitBlueprint('medium-tank');
      emptyBp.slots.forEach((s) => { s.installed = false; });
      const withTurrets = createDefaultUnitBlueprint('medium-tank');
      check('炮塔压重使底盘极速下降', assembleUnit(emptyBp).summary.maxSpeed > assembleUnit(withTurrets).summary.maxSpeed);

      const wBp = createDefaultUnitBlueprint('medium-tank');
      wBp.slots = [createSlotAssembly('heavy-cannon'), createSlotAssembly('machine-gun')];
      const wUnit = assembleUnit(wBp);
      check('双炮位 DPS 等于各武器 DPS 之和', Math.abs(wUnit.summary.totalSustainedDps - (WEAPON_CATALOG['heavy-cannon'].damage / 3.5 + WEAPON_CATALOG['machine-gun'].damage * (60 / 8.4))) < 0.5);

      const hitRes = wUnit.evaluateSlotFire(0, 216, 10);
      check('重炮对 120mm 重甲在有效射程内满穿 520 伤害', hitRes !== null && hitRes.penetrated && Math.abs(hitRes.damage - 520) < 1e-6);
      check('弹丸命中时弹速恒等于初速 20（无反弹加速）', hitRes !== null && hitRes.velocity === 20);

      const mem: Record<string, string> = {};
      const storage: StorageLike = {
        getItem: (k) => mem[k] ?? null,
        setItem: (k, v) => { mem[k] = v; },
        removeItem: (k) => { delete mem[k]; },
      };
      const lib = new UnitLibrary({ storage, seedStarters: false });
      const saved = lib.create(wBp);
      const lib2 = new UnitLibrary({ storage, seedStarters: false });
      check('机库存储跨实例恢复一致', lib2.get(saved.id)?.name === saved.name);
      // 不触碰真实 localStorage 机库，只返回只读校验

      const starters = createStarterBlueprints();
      check('示例机库可正常生成 3 套可组装蓝图', starters.length === 3 && starters.every((b) => assembleUnit(b).summary.totalCombatWeight > 0));

      const hpThin = computeUnitSurvival(assembleUnit(unitWithSelf('light-tank', 10)));
      const hpThick = computeUnitSurvival(assembleUnit(unitWithSelf('light-tank', 200)));
      check('底盘血条独立于装甲厚度（厚甲只提升防御不改血条上限）', hpThin.maxHullHp === hpThick.maxHullHp && hpThick.hullDefense > hpThin.hullDefense);

      const survMg = computeUnitSurvival(assembleUnit(unitWithSelf('medium-tank', 80, 'machine-gun')));
      const survHv = computeUnitSurvival(assembleUnit(unitWithSelf('medium-tank', 80, 'heavy-cannon')));
      check('核心爆炸范围取决于核心能量并计入炮台伤害加成', survHv.blastRadius > survMg.blastRadius && survHv.centerRawDamage > survMg.centerRawDamage);
    } catch (err) {
      failed += 1;
      logs.push(`✖ 自检抛出异常：${err instanceof Error ? err.message : String(err)}`);
    }

    outEl.textContent = `自检结果：${passed} 通过 / ${failed} 失败\n${logs.join('\n')}`;
    outEl.style.color = failed === 0 ? 'var(--emerald)' : 'var(--rose)';
  }
}

/** 仅供页面内自检构造临时蓝图（纯函数辅助） */
function unitWithSelf(
  profile: ChassisProfileId,
  armorMm: number,
  weapon: WeaponKind = 'light-cannon',
): UnitBlueprint {
  const bp = createDefaultUnitBlueprint(profile);
  bp.armorThickness = armorMm;
  bp.slots = [createSlotAssembly(weapon, { installed: true })];
  return bp;
}
