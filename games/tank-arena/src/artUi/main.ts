/**
 * 美术 UI（art-ui.html）入口 · ART UI LAB / 10
 *
 * 独立于游戏页面之外的界面美术总览页：
 * - 01 实战 HUD 演示：双方基地耐久 / 战术雷达 / 车体状态 / 武器槽位 / 转盘探测器 / 战场日志 / 操作提示（可交互演示，不写入任何游戏状态）；
 * - 02 界面组件库：按钮 / 页签与分段 / 表单 / 徽章 / 状态条与读数 / 提示与反馈；
 * - 03 色彩 · 字体 · 材质：色板与字体样张（色板直接读取自各美术模块）；
 * - 04 美术资源速览：底盘 / 武器 / 探测器 / 基地 / 小地图精灵（全部由真实绘制函数实时绘制）。
 */

import './artUi.css';

import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId } from '../chassis/chassisModel';
import { CHASSIS_PALETTE, paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { WEAPON_ACCENT_COLORS, WEAPON_CATALOG, WEAPON_ORDER } from '../weapons/catalog';
import { WEAPON_PALETTE, paintWeapon } from '../weapons/weaponTexture';
import type { WeaponKind } from '../weapons/types';
import {
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  type DetectorKind,
} from '../turret/detector';
import {
  DETECTOR_ART_MODELS,
  DETECTOR_ART_PALETTE,
  paintDetector,
  paintDetectorOnPlatform,
} from '../detectorArt';
import { paintBase } from '../baseArt';
import { BASE_SPEC, BASE_TURRET_LAYOUT } from '../base/spec';
import type { BaseSide } from '../base/types';
import {
  MINIMAP_ART_PALETTE,
  MINIMAP_RUNTIME_ICON_SIZES,
  MINIMAP_SPRITE_FRAMES,
  MINIMAP_SWEEP_ART,
} from '../minimapArt/minimapArtModel';
import {
  createMinimapArtTextures,
  paintMinimapBaseHealthBar,
  paintMinimapFrame,
  renderMinimapSpriteCanvas,
  rgbaColor,
} from '../minimapArt/minimapArtTexture';
import {
  EXPLOSION_ART_FRAMES,
  EXPLOSION_ART_SCORCH,
  paintExplosionFrame,
  paintExplosionScorch,
} from '../explosionArt';
import {
  HIT_ART_DIRECTION,
  HIT_ART_IMPACTS,
  HIT_ART_IMPACT_ORDER,
  HIT_ART_MARKERS,
  HIT_ART_MARKER_ORDER,
  hitImpactLife,
  hitMarkerLife,
  paintHitDirection,
  paintHitImpact,
  paintHitMarker,
} from '../hitArt';

/* ───────────────────────── 通用工具 ───────────────────────── */

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少 #${id}`);
  return el as T;
}

function ctx2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return ctx;
}

/** #RRGGBB → rgba(r, g, b, a)（用于把色板 hex 写成半透明底色 / 描边） */
function hexA(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function fmtTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/* ───────────────────────── 01 · 实战 HUD 演示 ───────────────────────── */

const DEMO_CHASSIS: ChassisId = 'medium-tank';
const INITIAL_BATTLE_TIME = 167; // 02:47
const MAX_LOG = 6;

/** 车体展示画布内部坐标（320 × 200） */
const TANK_CX = 160;
const TANK_CY = 98;
const TANK_SCALE = 1.72;
/** 武器瞄准角限幅：保证炮口不超出展示画布 */
const TANK_AIM_MIN = -0.62;
const TANK_AIM_MAX = 1.0;

interface HudState {
  weapon: WeaponKind;
  detector: DetectorKind;
  playerBaseHp: number;
  enemyBaseHp: number;
  /** 距上次开火经过的秒数：>= 当前武器 reloadTime 表示装填就绪 */
  reloadElapsed: number;
  /** 武器后坐量 0–1 */
  recoil: number;
  /** 武器当前瞄准角（弧度） */
  weaponAngle: number;
  aimActive: boolean;
  aimX: number;
  aimY: number;
  battleTime: number;
}

const state: HudState = {
  weapon: 'standard-cannon',
  detector: 'radar',
  playerBaseHp: BASE_SPEC.maxHp,
  enemyBaseHp: BASE_SPEC.maxHp,
  reloadElapsed: WEAPON_CATALOG['standard-cannon'].reloadTime,
  recoil: 0,
  weaponAngle: -0.18,
  aimActive: false,
  aimX: 0,
  aimY: 0,
  battleTime: INITIAL_BATTLE_TIME,
};

const fireBtn = $<HTMLButtonElement>('hud-fire');
const hitPlayerBtn = $<HTMLButtonElement>('hud-hit');
const hitEnemyBtn = $<HTMLButtonElement>('hud-hit-enemy');
const resetBtn = $<HTMLButtonElement>('hud-reset');
const playerBaseEl = $<HTMLDivElement>('base-player');
const enemyBaseEl = $<HTMLDivElement>('base-enemy');
const playerFill = $<HTMLElement>('base-player-fill');
const enemyFill = $<HTMLElement>('base-enemy-fill');
const playerText = $<HTMLSpanElement>('base-player-text');
const enemyText = $<HTMLSpanElement>('base-enemy-text');
const clockEl = $<HTMLSpanElement>('hud-clock');
const radarCanvas = $<HTMLCanvasElement>('hud-radar');
const radarTag = $<HTMLSpanElement>('radar-tag');
const radarMode = $<HTMLSpanElement>('radar-mode');
const radarContact = $<HTMLSpanElement>('radar-contact');
const tankCanvas = $<HTMLCanvasElement>('hud-tank');
const hullTag = $<HTMLSpanElement>('hull-tag');
const hullName = $<HTMLElement>('hull-name');
const hullAccent = $<HTMLSpanElement>('hull-accent');
const hullKeywords = $<HTMLUListElement>('hull-keywords');
const weaponsEl = $<HTMLDivElement>('hud-weapons');
const reloadFill = $<HTMLElement>('hud-reload-fill');
const reloadLabel = $<HTMLSpanElement>('hud-reload-label');
const detectorSeg = $<HTMLDivElement>('hud-detector-seg');
const detectorSpec = $<HTMLDListElement>('hud-detector-spec');
const logEl = $<HTMLUListElement>('hud-log');

/* ── 战场日志 ── */

const INITIAL_LOG: ReadonlyArray<readonly [number, string, string, string]> = [
  [161, '系统', 'sys', '战斗开始 · 中型坦克进入战场'],
  [163, '探测', 'det', '雷达脉冲接触 · 敌方 12 格 · 方位 052°'],
  [165, '命中', 'hit', '标准炮 击穿 敌方基地 -240'],
  [166, '探测', 'ir', '红外扫掠接触 · 精确位置锁定'],
  [167, '受击', 'warn', '敌方速射机枪 命中我方 装甲 -20'],
];

function appendLog(time: string, tag: string, tone: string, text: string): void {
  const li = document.createElement('li');
  const timeEl = document.createElement('time');
  timeEl.textContent = time;
  const tagEl = document.createElement('span');
  tagEl.className = `au-log-tag tone-${tone}`;
  tagEl.textContent = tag;
  const textEl = document.createElement('span');
  textEl.className = 'au-log-text';
  textEl.textContent = text;
  li.append(timeEl, tagEl, textEl);
  logEl.prepend(li);
  while (logEl.children.length > MAX_LOG) logEl.lastElementChild?.remove();
}

function pushLog(tag: string, tone: string, text: string): void {
  appendLog(fmtTime(state.battleTime), tag, tone, text);
}

function resetLog(): void {
  logEl.replaceChildren();
  for (const [t, tag, tone, text] of INITIAL_LOG) appendLog(fmtTime(t), tag, tone, text);
}

/* ── 双方基地耐久 ── */

function updateBaseBars(): void {
  const max = BASE_SPEC.maxHp;
  const turrets = BASE_TURRET_LAYOUT.length;
  const p = state.playerBaseHp;
  const e = state.enemyBaseHp;
  playerFill.style.width = `${(p / max) * 100}%`;
  enemyFill.style.width = `${(e / max) * 100}%`;
  playerText.textContent = p > 0 ? `${Math.ceil(p)} / ${max} · 炮塔 ${turrets}/${turrets}` : `0 / ${max} · 已毁`;
  enemyText.textContent = e > 0 ? `${Math.ceil(e)} / ${max} · 炮塔 ${turrets}/${turrets}` : `0 / ${max} · 已毁`;
}

function flashBase(el: HTMLElement): void {
  el.classList.remove('is-hit');
  void el.offsetWidth;
  el.classList.add('is-hit');
  window.setTimeout(() => el.classList.remove('is-hit'), 420);
}

function hitBase(side: BaseSide, dmg: number, tag: string, tone: string, text: string): void {
  const current = side === 'player' ? state.playerBaseHp : state.enemyBaseHp;
  if (current <= 0) return;
  if (side === 'player') state.playerBaseHp = Math.max(0, current - dmg);
  else state.enemyBaseHp = Math.max(0, current - dmg);
  flashBase(side === 'player' ? playerBaseEl : enemyBaseEl);
  updateBaseBars();
  pushLog(tag, tone, text);
  const next = side === 'player' ? state.playerBaseHp : state.enemyBaseHp;
  if (next <= 0) pushLog('击毁', 'warn', `${side === 'player' ? '我方' : '敌方'}基地已被摧毁`);
}

/* ── 武器槽位与装填 ── */

function buildWeaponList(): void {
  for (const id of WEAPON_ORDER) {
    const spec = WEAPON_CATALOG[id];
    const accent = WEAPON_ACCENT_COLORS[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'au-weapon';
    btn.setAttribute('role', 'radio');
    btn.dataset.weapon = id;
    btn.style.setProperty('--accent', accent);
    btn.style.setProperty('--accent-soft', hexA(accent, 0.16));

    const icon = document.createElement('canvas');
    icon.width = 76;
    icon.height = 48;
    icon.setAttribute('aria-hidden', 'true');
    paintWeapon(ctx2d(icon), id, { centerX: 18, centerY: 24, scale: 0.6, rotation: 0 });

    const info = document.createElement('span');
    info.className = 'au-weapon-info';
    const name = document.createElement('span');
    name.className = 'au-weapon-name';
    name.append(spec.name);
    const cal = document.createElement('em');
    cal.textContent = `${spec.caliberMm} mm`;
    name.append(cal);
    const stats = document.createElement('span');
    stats.className = 'au-weapon-stats';
    stats.textContent = `伤害 ${spec.damage} · 穿深 ${spec.penetration} · 装填 ${spec.reloadTime}s`;
    info.append(name, stats);

    const dot = document.createElement('i');
    dot.className = 'au-weapon-dot';
    dot.setAttribute('aria-hidden', 'true');

    btn.append(icon, info, dot);
    btn.addEventListener('click', () => selectWeapon(id));
    weaponsEl.appendChild(btn);
  }
}

function syncWeaponUI(): void {
  for (const btn of weaponsEl.querySelectorAll<HTMLButtonElement>('.au-weapon')) {
    const active = btn.dataset.weapon === state.weapon;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  }
}

function updateReloadUI(): void {
  const spec = WEAPON_CATALOG[state.weapon];
  const reloading = state.reloadElapsed < spec.reloadTime;
  const ratio = reloading ? Math.min(1, state.reloadElapsed / spec.reloadTime) : 1;
  reloadFill.style.width = `${(ratio * 100).toFixed(1)}%`;
  reloadFill.className = reloading ? 'amber' : 'cyan';
  if (reloading) {
    const remain = Math.max(0, spec.reloadTime - state.reloadElapsed);
    reloadLabel.textContent = `${spec.name} · 装填中 ${remain.toFixed(1)}s / ${spec.reloadTime.toFixed(1)}s`;
    fireBtn.disabled = true;
    fireBtn.textContent = `装填中 ${remain.toFixed(1)}s`;
  } else {
    reloadLabel.textContent = `${spec.name} · 装填就绪`;
    fireBtn.disabled = false;
    fireBtn.textContent = '试射当前武器';
  }
}

function selectWeapon(id: WeaponKind): void {
  if (state.weapon === id) return;
  state.weapon = id;
  state.reloadElapsed = WEAPON_CATALOG[id].reloadTime;
  state.recoil = 0;
  syncWeaponUI();
  updateReloadUI();
  pushLog('武器', 'sys', `切换武器 · ${WEAPON_CATALOG[id].name}`);
}

function fireWeapon(): void {
  const spec = WEAPON_CATALOG[state.weapon];
  if (state.reloadElapsed < spec.reloadTime) return;
  state.reloadElapsed = 0;
  state.recoil = 1;
  updateReloadUI();
  pushLog(
    '试射',
    'hit',
    `${spec.name} 单发 · 伤害 ${spec.damage} / 穿深 ${spec.penetration} / 弹速 ${spec.muzzleVelocity} 格/s`,
  );
}

/* ── 转盘探测器 ── */

function syncDetectorUI(): void {
  for (const btn of detectorSeg.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.det === state.detector);
  }
  const ir = INFRARED_DETECTOR_SPEC;
  const radar = RADAR_DETECTOR_SPEC;
  const rows: Array<[string, string]> =
    state.detector === 'infrared'
      ? [
          ['扫描方式', `±${ir.halfAngleDeg}° 扇区 · 光速往复`],
          ['射程 / 记忆', `${ir.range} 格 · ${ir.contactHold}s`],
          ['质量 / 功耗', `${ir.mass} t · I_fac ${ir.inertiaFactor} · ${ir.powerDraw} PU`],
          ['耐久 / 识别', `${ir.maxHp} HP · DEF ${ir.defense} · 无 IFF`],
        ]
      : [
          ['扫描方式', `360° 圆波 · 脉冲 ${radar.pulseInterval}s`],
          ['射程 / 记忆', `${radar.range} 格 · 量化 ${radar.rangeStep} 格 / ${radar.azimuthStepDeg}°`],
          ['质量 / 功耗', `${radar.mass} t · I_fac ${radar.inertiaFactor} · ${radar.powerDraw} PU`],
          ['耐久 / 识别', `${radar.maxHp} HP · DEF ${radar.defense} · 带 IFF`],
        ];
  detectorSpec.replaceChildren();
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    row.append(dt, dd);
    detectorSpec.appendChild(row);
  }
  if (state.detector === 'infrared') {
    radarTag.textContent = 'INFRARED';
    radarMode.textContent = '红外 · ±30° 扇区扫掠';
    radarContact.textContent = '接触 1 · 无 IFF';
  } else {
    radarTag.textContent = 'RADAR';
    radarMode.textContent = '雷达 · 360° 圆波脉冲';
    radarContact.textContent = '接触 1 · 带 IFF';
  }
}

function selectDetector(kind: DetectorKind): void {
  if (state.detector === kind) return;
  state.detector = kind;
  syncDetectorUI();
  pushLog(
    '探测',
    kind === 'infrared' ? 'ir' : 'det',
    kind === 'infrared' ? '换装 红外探测器 · ±30° 扇扫' : '换装 雷达探测器 · 360° 圆波',
  );
}

/* ── 车体展示画布：真实美术绘制（底盘 → 转动平台 → 探测器 → 武器） ── */

const tankCtx = ctx2d(tankCanvas);

function drawTank(time: number): void {
  const ctx = tankCtx;
  const w = tankCanvas.width;
  const h = tankCanvas.height;
  ctx.clearRect(0, 0, w, h);

  // 底纹：径向柔光 + 工程网格
  const glowBg = ctx.createRadialGradient(w / 2, h / 2, 12, w / 2, h / 2, w * 0.62);
  glowBg.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
  glowBg.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glowBg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 20; x < w; x += 24) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 14; y < h; y += 24) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();

  // 地面回转参考环
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.arc(TANK_CX, TANK_CY, 86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const model = CHASSIS_MODELS[DEMO_CHASSIS];
  const iface = model.interfaces[0];
  const pivotX = TANK_CX + iface.x * TANK_SCALE;
  const pivotY = TANK_CY + iface.y * TANK_SCALE;

  paintChassis(ctx, DEMO_CHASSIS, {
    centerX: TANK_CX,
    centerY: TANK_CY,
    scale: TANK_SCALE,
    rotation: 0,
    includePlatform: false,
  });
  paintTurretPlatform(ctx, DEMO_CHASSIS, {
    centerX: TANK_CX,
    centerY: TANK_CY,
    scale: TANK_SCALE,
    rotation: 0,
    platformRotation: 0,
  });
  paintDetectorOnPlatform(ctx, DEMO_CHASSIS, state.detector, {
    centerX: TANK_CX,
    centerY: TANK_CY,
    scale: TANK_SCALE,
    rotation: 0,
    platformRotation: 0,
    glow: 0.65 + 0.35 * Math.sin(time * 4.2),
  });
  paintWeapon(ctx, state.weapon, {
    centerX: pivotX,
    centerY: pivotY,
    scale: TANK_SCALE,
    rotation: state.weaponAngle,
    recoil: state.recoil,
  });
}

/* ── 战术雷达画布：小地图美术真实贴图 + 雷达 / 红外两种扫描形态 ── */

const radarCtx = ctx2d(radarCanvas);
const radarArt = createMinimapArtTextures();
const RADAR_GRID_STEP = 64;

const RADAR_LAYOUT = {
  player: { x: 110, y: 146, heading: -1.0 },
  enemy: { x: 158, y: 70, heading: 2.13 },
  playerBase: { x: 36, y: 184 },
  enemyBase: { x: 184, y: 36 },
} as const;

function drawRadar(time: number): void {
  const ctx = radarCtx;
  const w = radarCanvas.width;
  const h = radarCanvas.height;
  ctx.clearRect(0, 0, w, h);

  // 底色
  const bg = ctx.createRadialGradient(w / 2, h / 2, 12, w / 2, h / 2, w * 0.72);
  bg.addColorStop(0, '#0a1a2e');
  bg.addColorStop(1, MINIMAP_ART_PALETTE.void);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 可四边无缝平铺的网格块
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (let y = 0; y < h; y += RADAR_GRID_STEP) {
    for (let x = 0; x < w; x += RADAR_GRID_STEP) {
      ctx.drawImage(radarArt.grid, x, y, RADAR_GRID_STEP, RADAR_GRID_STEP);
    }
  }
  ctx.restore();

  const pl = RADAR_LAYOUT.player;
  const en = RADAR_LAYOUT.enemy;

  // 等距距离环
  ctx.save();
  ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.gridLine, 0.16);
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  for (const r of [44, 88]) {
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // 扫描形态：雷达 360° 旋转扫描扇面 / 红外 ±30° 往复扇区
  if (state.detector === 'radar') {
    const range = 220;
    const half = (range * MINIMAP_SWEEP_ART.size) / 2 / MINIMAP_SWEEP_ART.effectiveRadius;
    ctx.save();
    ctx.translate(pl.x, pl.y);
    ctx.rotate(time * 1.15);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(radarArt.sweep, -half, -half, half * 2, half * 2);
    ctx.restore();
  } else {
    const half = (INFRARED_DETECTOR_SPEC.halfAngleDeg * Math.PI) / 180;
    const dir = pl.heading + 0.34 * Math.sin(time * 1.6);
    const radius = 136;
    const fan = ctx.createRadialGradient(pl.x, pl.y, 8, pl.x, pl.y, radius);
    fan.addColorStop(0, 'rgba(255, 122, 47, 0.36)');
    fan.addColorStop(0.55, 'rgba(255, 122, 47, 0.15)');
    fan.addColorStop(1, 'rgba(255, 122, 47, 0)');
    ctx.save();
    ctx.fillStyle = fan;
    ctx.beginPath();
    ctx.moveTo(pl.x, pl.y);
    ctx.arc(pl.x, pl.y, radius, dir - half, dir + half);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 122, 47, 0.72)';
    ctx.lineWidth = 1.1;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(pl.x, pl.y);
      ctx.lineTo(pl.x + Math.cos(dir + s * half) * radius, pl.y + Math.sin(dir + s * half) * radius);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 241, 224, 0.85)';
    ctx.beginPath();
    ctx.moveTo(pl.x, pl.y);
    ctx.lineTo(pl.x + Math.cos(dir) * radius, pl.y + Math.sin(dir) * radius);
    ctx.stroke();
    ctx.restore();
  }

  // 基地信标 + 基地耐久条（与顶部演示 HP 联动）
  const baseIcon = MINIMAP_RUNTIME_ICON_SIZES.base;
  for (const side of ['player', 'enemy'] as const) {
    const pos = side === 'player' ? RADAR_LAYOUT.playerBase : RADAR_LAYOUT.enemyBase;
    const hp = side === 'player' ? state.playerBaseHp : state.enemyBaseHp;
    ctx.drawImage(
      side === 'player' ? radarArt.basePlayer : radarArt.baseEnemy,
      pos.x - baseIcon / 2,
      pos.y - baseIcon / 2,
      baseIcon,
      baseIcon,
    );
    paintMinimapBaseHealthBar(ctx, pos.x, pos.y + 9, 15, hp / BASE_SPEC.maxHp, side);
  }

  // 敌方接触：回波扩散环 + 锁定准星 + 裂菱 + 距离标注
  const pulse = (time % 1.6) / 1.6;
  const pingSize = 22 * (0.8 + pulse * 1.1);
  ctx.save();
  ctx.globalAlpha = (1 - pulse) * 0.9;
  ctx.drawImage(radarArt.pingEnemy, en.x - pingSize / 2, en.y - pingSize / 2, pingSize, pingSize);
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.translate(en.x, en.y);
  ctx.rotate(time * 0.6);
  ctx.drawImage(radarArt.reticle, -14, -14, 28, 28);
  ctx.restore();
  ctx.save();
  ctx.translate(en.x, en.y);
  ctx.rotate(en.heading);
  ctx.drawImage(radarArt.enemy, -11, -11, 22, 22);
  ctx.restore();
  ctx.fillStyle = rgbaColor(MINIMAP_ART_PALETTE.enemyLight, 0.92);
  ctx.font = '9px Consolas, "Cascadia Code", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('12 格', en.x, en.y - 17);

  // 玩家瞄准线 + 我方箭头（随航向旋转）
  ctx.save();
  ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.aim, 0.8);
  ctx.lineWidth = 1.1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(pl.x, pl.y);
  ctx.lineTo(en.x, en.y);
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.translate(pl.x, pl.y);
  ctx.rotate(pl.heading);
  ctx.drawImage(radarArt.player, -12, -12, 24, 24);
  ctx.restore();

  // 边框角标 + 刻度 + 内边框
  paintMinimapFrame(ctx, w, h, radarArt.frameCorner, MINIMAP_RUNTIME_ICON_SIZES.frameCorner);
}

/* ── 车体画布：鼠标悬停瞄准 ── */

tankCanvas.addEventListener('pointermove', (e) => {
  const rect = tankCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  state.aimX = ((e.clientX - rect.left) / rect.width) * tankCanvas.width;
  state.aimY = ((e.clientY - rect.top) / rect.height) * tankCanvas.height;
  state.aimActive = true;
});
tankCanvas.addEventListener('pointerleave', () => {
  state.aimActive = false;
});

/* ── 演示主循环 ── */

let lastFrame = performance.now();

function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const time = now / 1000;

  state.battleTime += dt;
  clockEl.textContent = fmtTime(state.battleTime);

  const spec = WEAPON_CATALOG[state.weapon];
  if (state.reloadElapsed < spec.reloadTime) {
    state.reloadElapsed = Math.min(spec.reloadTime, state.reloadElapsed + dt);
    updateReloadUI();
  }
  if (state.recoil > 0) state.recoil = Math.max(0, state.recoil - dt * 3.6);

  const model = CHASSIS_MODELS[DEMO_CHASSIS];
  const iface = model.interfaces[0];
  const pivotX = TANK_CX + iface.x * TANK_SCALE;
  const pivotY = TANK_CY + iface.y * TANK_SCALE;
  let target: number;
  if (state.aimActive) {
    target = Math.atan2(state.aimY - pivotY, state.aimX - pivotX);
    target = Math.max(TANK_AIM_MIN, Math.min(TANK_AIM_MAX, target));
  } else {
    target = -0.16 + 0.26 * Math.sin(time * 0.9);
  }
  state.weaponAngle += (target - state.weaponAngle) * Math.min(1, dt * 7);

  drawTank(time);
  drawRadar(time);
  requestAnimationFrame(tick);
}

function resetDemo(): void {
  state.weapon = 'standard-cannon';
  state.detector = 'radar';
  state.playerBaseHp = BASE_SPEC.maxHp;
  state.enemyBaseHp = BASE_SPEC.maxHp;
  state.reloadElapsed = WEAPON_CATALOG['standard-cannon'].reloadTime;
  state.recoil = 0;
  state.weaponAngle = -0.18;
  state.aimActive = false;
  state.battleTime = INITIAL_BATTLE_TIME;
  playerBaseEl.classList.remove('is-hit');
  enemyBaseEl.classList.remove('is-hit');
  clockEl.textContent = fmtTime(state.battleTime);
  updateBaseBars();
  syncWeaponUI();
  updateReloadUI();
  syncDetectorUI();
  resetLog();
}

fireBtn.addEventListener('click', fireWeapon);
hitPlayerBtn.addEventListener('click', () => hitBase('player', 500, '受击', 'warn', '敌方重炮 击穿 我方基地 -500'));
hitEnemyBtn.addEventListener('click', () => hitBase('enemy', 240, '命中', 'hit', '标准炮 击穿 敌方基地 -240'));
resetBtn.addEventListener('click', resetDemo);
detectorSeg.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-det]');
  if (!btn) return;
  const det = btn.dataset.det;
  if (det === 'infrared' || det === 'radar') selectDetector(det);
});

/* ── 车体面板信息（读取真实底盘模型） ── */

const demoModel = CHASSIS_MODELS[DEMO_CHASSIS];
hullTag.textContent = demoModel.nameEn;
hullName.textContent = demoModel.name;
hullAccent.textContent = `${demoModel.accentName} ${demoModel.accent.toUpperCase()}`;
hullAccent.style.setProperty('--c', demoModel.accent);
hullKeywords.replaceChildren();
for (const kw of demoModel.keywords) {
  const li = document.createElement('li');
  li.textContent = kw;
  hullKeywords.appendChild(li);
}

/* ───────────────────────── 02 · 界面组件库交互 ───────────────────────── */

const kitTabs = $<HTMLDivElement>('kit-tabs');
kitTabs.addEventListener('click', (e) => {
  const tab = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('.au-tab');
  if (!tab) return;
  for (const b of kitTabs.querySelectorAll<HTMLButtonElement>('.au-tab')) {
    const active = b === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  }
});

const kitSeg = document.querySelector<HTMLDivElement>('.au-seg-demo');
if (kitSeg) {
  kitSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button');
    if (!btn) return;
    for (const b of kitSeg.querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('active', b === btn);
  });
}

const kitRange = $<HTMLInputElement>('kit-range');
const kitRangeOut = $<HTMLOutputElement>('kit-range-out');
kitRange.addEventListener('input', () => {
  kitRangeOut.textContent = `${kitRange.value}°`;
});

const kitWeaponBadges = $<HTMLDivElement>('kit-weapon-badges');
for (const id of WEAPON_ORDER) {
  const accent = WEAPON_ACCENT_COLORS[id];
  const badge = document.createElement('span');
  badge.className = 'au-badge';
  badge.style.setProperty('--c', accent);
  badge.style.setProperty('--soft', hexA(accent, 0.12));
  const dot = document.createElement('i');
  dot.setAttribute('aria-hidden', 'true');
  badge.append(dot, WEAPON_CATALOG[id].name);
  kitWeaponBadges.appendChild(badge);
}

/* ───────────────────────── 03 · 色彩 · 字体 · 材质 ───────────────────────── */

function appendSwatch(parent: HTMLElement, name: string, hex: string, token: string): void {
  const el = document.createElement('div');
  el.className = 'au-swatch';
  const chip = document.createElement('i');
  chip.style.setProperty('--c', hex);
  chip.setAttribute('aria-hidden', 'true');
  const info = document.createElement('div');
  const b = document.createElement('b');
  b.textContent = name;
  const span = document.createElement('span');
  span.textContent = hex.toUpperCase();
  const em = document.createElement('em');
  em.textContent = token;
  info.append(b, span, em);
  el.append(chip, info);
  parent.appendChild(el);
}

const swatchMaterial = $<HTMLDivElement>('swatch-material');
const swatchSemantic = $<HTMLDivElement>('swatch-semantic');
const swatchWeapon = $<HTMLDivElement>('swatch-weapon');
const swatchChassis = $<HTMLDivElement>('swatch-chassis');

for (const [name, hex, token] of [
  ['结构暗部', CHASSIS_PALETTE.structure, 'structure'],
  ['机械蓝灰', CHASSIS_PALETTE.mechanical, 'mechanical'],
  ['机械亮面', CHASSIS_PALETTE.mechanicalHi, 'mechanicalHi'],
  ['机械高光', CHASSIS_PALETTE.mechanicalLight, 'mechanicalLight'],
  ['陶瓷装甲', CHASSIS_PALETTE.ceramic, 'ceramic'],
  ['陶瓷暗面', CHASSIS_PALETTE.ceramicShade, 'ceramicShade'],
  ['高光', CHASSIS_PALETTE.highlight, 'highlight'],
  ['深缝', CHASSIS_PALETTE.seam, 'seam'],
  ['黄铜弹链', WEAPON_PALETTE.brass, 'brass'],
] as const) {
  appendSwatch(swatchMaterial, name, hex, token);
}

for (const [name, hex, token] of [
  ['我方', MINIMAP_ART_PALETTE.player, 'player'],
  ['我方亮', MINIMAP_ART_PALETTE.playerLight, 'playerLight'],
  ['敌方', MINIMAP_ART_PALETTE.enemy, 'enemy'],
  ['敌方亮', MINIMAP_ART_PALETTE.enemyLight, 'enemyLight'],
  ['红外探测器', DETECTOR_ART_PALETTE.irLens, 'irLens'],
  ['雷达探测器', DETECTOR_ART_PALETTE.radarDish, 'radarDish'],
  ['危险地形', MINIMAP_ART_PALETTE.lava, 'lava'],
  ['致命警示', MINIMAP_ART_PALETTE.hazard, 'hazard'],
  ['瞄准线', MINIMAP_ART_PALETTE.aim, 'aim'],
] as const) {
  appendSwatch(swatchSemantic, name, hex, token);
}

for (const id of WEAPON_ORDER) {
  appendSwatch(swatchWeapon, WEAPON_CATALOG[id].name, WEAPON_ACCENT_COLORS[id], id);
}

for (const id of CHASSIS_ORDER) {
  const m = CHASSIS_MODELS[id];
  appendSwatch(swatchChassis, `${m.name} · ${m.accentName}`, m.accent, id);
}

/* ───────────────────────── 04 · 美术资源速览 ───────────────────────── */

const assetChassis = $<HTMLDivElement>('asset-chassis');
const assetWeapons = $<HTMLDivElement>('asset-weapons');
const assetDuo = $<HTMLDivElement>('asset-duo');
const assetSprites = $<HTMLDivElement>('asset-sprites');
const assetExplosion = $<HTMLDivElement>('asset-explosion');
const assetHit = $<HTMLDivElement>('asset-hit');

function createAssetCard(
  parent: HTMLElement,
  width: number,
  height: number,
  title: string,
  en: string,
  chipText: string,
  chipColor: string,
  smallText: string,
): HTMLCanvasElement {
  const card = document.createElement('article');
  card.className = 'au-asset-card';

  const stage = document.createElement('div');
  stage.className = 'au-asset-stage';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden', 'true');
  stage.appendChild(canvas);

  const meta = document.createElement('div');
  meta.className = 'au-asset-meta';
  const titleEl = document.createElement('b');
  titleEl.append(title);
  const enEl = document.createElement('em');
  enEl.textContent = en;
  titleEl.appendChild(enEl);
  const chip = document.createElement('span');
  chip.className = 'au-chip';
  chip.style.setProperty('--c', chipColor);
  chip.textContent = chipText;
  const small = document.createElement('small');
  small.textContent = smallText;
  meta.append(titleEl, chip, small);

  card.append(stage, meta);
  parent.appendChild(card);
  return canvas;
}

// 四类底盘：paintChassis（含转动平台）
for (const id of CHASSIS_ORDER) {
  const m = CHASSIS_MODELS[id];
  const canvas = createAssetCard(
    assetChassis,
    220,
    140,
    m.name,
    m.nameEn,
    `${m.accentName} ${m.accent.toUpperCase()}`,
    m.accent,
    m.keywords.join(' · '),
  );
  paintChassis(ctx2d(canvas), id, { centerX: 110, centerY: 70, scale: 1.32, rotation: 0 });
}

// 四种武器：paintWeapon
for (const id of WEAPON_ORDER) {
  const spec = WEAPON_CATALOG[id];
  const accent = WEAPON_ACCENT_COLORS[id];
  const canvas = createAssetCard(
    assetWeapons,
    200,
    120,
    spec.name,
    id.toUpperCase(),
    `${spec.caliberMm} mm · ${accent.toUpperCase()}`,
    accent,
    `伤害 ${spec.damage} · 穿深 ${spec.penetration} · 装填 ${spec.reloadTime}s · 射程 ${spec.effectiveRange} 格`,
  );
  paintWeapon(ctx2d(canvas), id, { centerX: 68, centerY: 60, scale: 1.3, rotation: 0 });
}

// 两种探测器：paintDetector
for (const kind of ['infrared', 'radar'] as const) {
  const model = DETECTOR_ART_MODELS[kind];
  const spec = kind === 'infrared' ? INFRARED_DETECTOR_SPEC : RADAR_DETECTOR_SPEC;
  const summary =
    kind === 'infrared'
      ? `±${INFRARED_DETECTOR_SPEC.halfAngleDeg}° 扇扫 · ${INFRARED_DETECTOR_SPEC.range} 格 · 无 IFF`
      : `360° 圆波 · ${RADAR_DETECTOR_SPEC.range} 格 · 带 IFF`;
  const canvas = createAssetCard(
    assetDuo,
    170,
    170,
    model.name,
    model.nameEn,
    `${spec.mass} t · ${spec.powerDraw} PU`,
    model.accent,
    summary,
  );
  // 探测器本体在 64 母版里只占约 15–18 单位：放大到约 120px 便于看清细节
  paintDetector(ctx2d(canvas), kind, {
    centerX: 85,
    centerY: 85,
    scale: kind === 'infrared' ? 7.6 : 6.8,
    rotation: 0,
    glow: 0.95,
  });
}

// 双方基地：paintBase（我方正面朝东 / 敌方正面朝西）
for (const side of ['player', 'enemy'] as const) {
  const accent = side === 'player' ? MINIMAP_ART_PALETTE.player : MINIMAP_ART_PALETTE.enemy;
  const canvas = createAssetCard(
    assetDuo,
    170,
    170,
    side === 'player' ? '我方基地' : '敌方基地',
    side === 'player' ? 'PLAYER BASE' : 'ENEMY BASE',
    `HP ${BASE_SPEC.maxHp} · DEF ${BASE_SPEC.defense}`,
    accent,
    `核心半径 ${BASE_SPEC.coreRadius} 格 · 平台 ${BASE_SPEC.footprintRadius} 格 · 炮塔 ${BASE_TURRET_LAYOUT.length} 座`,
  );
  paintBase(ctx2d(canvas), side, {
    centerX: 85,
    centerY: 85,
    scale: 0.6,
    rotation: side === 'player' ? 0 : Math.PI,
    turretAngle: side === 'player' ? -0.35 : Math.PI + 0.35,
  });
}

// 小地图精灵：renderMinimapSpriteCanvas（9 张 128×128 母版）
for (const frame of MINIMAP_SPRITE_FRAMES) {
  const card = document.createElement('article');
  card.className = 'au-sprite-card';
  const canvas = renderMinimapSpriteCanvas(frame.key, 96);
  canvas.setAttribute('aria-hidden', 'true');
  const label = document.createElement('b');
  label.textContent = frame.label;
  const key = document.createElement('span');
  key.textContent = frame.key;
  card.append(canvas, label, key);
  assetSprites.appendChild(card);
}

// 坦克核心殉爆序列帧：paintExplosionFrame（8 帧）+ paintExplosionScorch（焦痕贴花）
for (const frame of EXPLOSION_ART_FRAMES) {
  const canvas = createAssetCard(
    assetExplosion,
    150,
    150,
    `F${frame.index} ${frame.label}`,
    frame.nameEn,
    `${(frame.start * 100).toFixed(0)}–${(frame.end * 100).toFixed(0)}% · ${frame.key}`,
    '#FDBA74',
    `冲击波 ${(frame.shockRadius * 100).toFixed(0)}% · 火球 ${(frame.fireballRadius * 100).toFixed(0)}% · 残片 ${frame.debris} · 余烬 ${frame.embers}`,
  );
  paintExplosionFrame(ctx2d(canvas), frame.index, { centerX: 75, centerY: 75, scale: 150 / 128, side: 'player' });
}
{
  const canvas = createAssetCard(
    assetExplosion,
    150,
    150,
    EXPLOSION_ART_SCORCH.label,
    EXPLOSION_ART_SCORCH.nameEn,
    `R ${EXPLOSION_ART_SCORCH.radius} 母版 px`,
    '#FB923C',
    `${EXPLOSION_ART_SCORCH.sootRays} 条烟熏 · ${EXPLOSION_ART_SCORCH.cracks} 条裂纹 · ${EXPLOSION_ART_SCORCH.debrisBits} 块残片 · ${EXPLOSION_ART_SCORCH.embers} 点余烬`,
  );
  paintExplosionScorch(ctx2d(canvas), { centerX: 75, centerY: 75, scale: 150 / 128 });
}

// 受击贴图与反馈标记：3 爆点 + 3 命中标记 + 1 受击方向指示
for (const kind of HIT_ART_IMPACT_ORDER) {
  const model = HIT_ART_IMPACTS[kind];
  const canvas = createAssetCard(
    assetHit,
    120,
    120,
    model.label,
    model.nameEn,
    `${model.accent} · 存活 ${hitImpactLife(kind).toFixed(2)}s`,
    model.accent,
    `爆点半径 ${model.burstRadius} · 尖角 ${model.spikeCount} · 破片 ${model.shards} · 火花 ${model.sparks} · 环半径 ${model.ringRadius}`,
  );
  paintHitImpact(ctx2d(canvas), kind, { centerX: 60, centerY: 60, scale: 120 / 64, progress: 0.06 });
}
for (const kind of HIT_ART_MARKER_ORDER) {
  const model = HIT_ART_MARKERS[kind];
  const canvas = createAssetCard(
    assetHit,
    120,
    120,
    model.label,
    model.nameEn,
    `${model.color} · 存活 ${hitMarkerLife(kind).toFixed(2)}s`,
    model.color,
    `刻线 ${model.armInner}–${model.armOuter} · 宽 ${model.armWidth} · 准星处弹出`,
  );
  paintHitMarker(ctx2d(canvas), kind, { centerX: 60, centerY: 60, scale: 120 / 64, progress: 0.08 });
}
{
  const canvas = createAssetCard(
    assetHit,
    120,
    120,
    HIT_ART_DIRECTION.label,
    HIT_ART_DIRECTION.nameEn,
    `${HIT_ART_DIRECTION.color} · 指向 +X`,
    HIT_ART_DIRECTION.color,
    `弧半径 ${HIT_ART_DIRECTION.radius} · 张角 ${HIT_ART_DIRECTION.spanDeg}° · 箭头尖端 ${HIT_ART_DIRECTION.arrowTipRadius}`,
  );
  paintHitDirection(ctx2d(canvas), { centerX: 60, centerY: 60, scale: 120 / 64 });
}

/* ───────────────────────── 初始化 ───────────────────────── */

buildWeaponList();
syncWeaponUI();
updateBaseBars();
updateReloadUI();
syncDetectorUI();
resetLog();
requestAnimationFrame(tick);
(window as unknown as { __artUiReady?: boolean }).__artUiReady = true;
