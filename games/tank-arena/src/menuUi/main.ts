/*! © @woaigemini · 坦克对战 · 署名与水印保留协议见 ATTRIBUTION.md */
/**
 * 坦克对战 · 独立主菜单界面（menu.html）入口
 *
 * 主菜单 UI：主菜单 / 匹配对战 / 人机对战 / 坦克库 / 设置。
 * - 匹配对战、人机对战与坦克库连通战斗地图（beta.html），并携带当前配装与战场；
 * - 主菜单与坦克库的坦克展示、对阵卡与匹配雷达均由真实美术函数实时绘制
 *   （paintChassis / paintTurretPlatform / paintWeapon / paintDetectorOnPlatform / 小地图贴图）。
 */

import './menuUi.css';

import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId } from '../chassis/chassisModel';
import { pickInitialGarageSlotId, rememberGarageSlotId } from '../garage/garageModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { getChassisSlotCount, SUB_TURRET_MASS_RATIO } from '../chassis/mount';
import { MOBILITY_PROFILES } from '../chassis/mobility';
import { WEAPON_ACCENT_COLORS, WEAPON_CATALOG, WEAPON_ORDER } from '../weapons/catalog';
import { SECONDARY_WEAPON_RULES } from '../weapons/secondary';
import { paintWeapon } from '../weapons/weaponTexture';
import type { WeaponKind } from '../weapons/types';
import { INFRARED_DETECTOR_SPEC, RADAR_DETECTOR_SPEC, type DetectorKind } from '../turret/detector';
import { DETECTOR_ART_MODELS, paintDetector, paintDetectorOnPlatform } from '../detectorArt';
import { MAP_SUMMARIES, type MapSummary } from '../maps/summary';
import { MINIMAP_ART_PALETTE, MINIMAP_SWEEP_ART } from '../minimapArt/minimapArtModel';
import { createMinimapArtTextures, rgbaColor } from '../minimapArt/minimapArtTexture';
import { MenuAudio, type MenuMusicId, type MenuSfxId } from './menuAudio';
import { ATTRIBUTION, attributionConsoleLine } from '../attribution';
import { initLoginArt } from './loginArt';
import { initLoginScreen } from './loginScreen';
import { LoadingScreen } from '../loading/loadingScreen';
import { createAccountStore } from '../account/accountStore';
import {
  loadPlayerControls,
  savePlayerControls,
  DEFAULT_CONTROL_SENSITIVITY,
  type ControlSensitivity,
  type MobileAdaptationMode,
} from '../gameControls/playerControls';
import { bindEmbedEscape, exitToPlatform, isEmbedded, notifyPlatformReady, withEmbedParams } from '../platform/embed';
import { openBattleShell, shouldUseBattleShell } from './battleShell';
import { registerGameServiceWorker, waitForGameServiceWorker } from '../platform/sw';
import {
  BOT_TACTICS,
  findBotTactic,
  registerBotTactic,
  type BotTacticDef,
  type BotTacticId,
} from '../game/bot/tactics';
import {
  TACTIC_PROGRAM_LABEL,
  createTacticProgramTemplate,
  readTacticProgramFile,
} from '../game/bot/programFile';
import {
  MAX_CUSTOM_TACTICS,
  loadCustomTacticPrograms,
  registerStoredCustomTactics,
  saveCustomTacticProgram,
} from '../game/bot/customStore';
import { NEURAL_STYLES, isNeuralStyleId, type NeuralStyleDef, type NeuralStyleId } from '../game/bot/neural/styles';
import { getNeuralStyleProgress, neuralWinRate } from '../game/bot/neural/store';
import { normalizeTankCode } from './tankCode';
import type { OnlinePhase, TankOnlineLobby } from './onlineLobby';
import {
  NICKNAME_RULES,
  createNicknameStore,
  normalizeNickname,
  validateNickname,
} from '../player/nickname';
import { createCareerStore, winRatePercent } from '../player/careerStore';
import { NICKNAME_ART_MODEL, paintNicknamePlate } from '../player/nicknameArt';
import {
  ACTION_LABELS,
  ACTION_SHORT_LABELS,
  TRACK_ACTIONS,
  TURRET_TRACK_ACTIONS,
  TURRET_WASD_ACTIONS,
  WASD_ACTIONS,
  createDefaultKeyBindings,
  formatKeyCode,
  formatMouseButton,
  isMouseFireButton,
  rebindKey,
  type ActionId,
  type HullControlMode,
  type KeyBindings,
  type MouseFireButton,
  type TurretControlMode,
} from '../controlDebug/bindings';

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

function fmtTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/** #RRGGBB → rgba(r, g, b, a)（用于把识别色写成半透明底色） */
function hexA(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/* ───────────────────────── 数据与状态 ───────────────────────── */

/**
 * 本地版（local.html）：只保留离线功能。
 * 所有联机入口降级为「无法联机，需要联网」提示，且不加载联机模块。
 */
const LOCAL_MODE =
  document.body.dataset.local === '1' || new URLSearchParams(location.search).get('local') === '1';

type ScreenId = 'login' | 'home' | 'match' | 'bot' | 'garage' | 'settings';
type MatchPhase = 'idle' | 'searching' | 'found' | 'ready';
type BotDifficulty = 'easy' | 'normal' | 'hard' | 'nightmare';
type QualityId = 'low' | 'medium' | 'high' | 'ultra';
type FpsId = '60' | '120' | 'off';
type SchemeKeysKind = 'hull-wasd' | 'hull-tracks' | 'turret-mouse' | 'turret-keys';
/** 本地导入的作战程序 ID（TA-TACTIC/1 协议强制 custom- 前缀） */
type CustomTacticId = `custom-${string}`;

/** 控制方案选项（与 src/controlDebug/bindings.ts 的操作方案一一对应） */
interface HullModeOption {
  id: HullControlMode;
  kicker: string;
  title: string;
  desc: string;
  keysKind: SchemeKeysKind;
}
interface TurretModeOption {
  id: TurretControlMode;
  kicker: string;
  title: string;
  desc: string;
  keysKind: SchemeKeysKind;
}

/** 玩家昵称系统：默认读取本地昵称档案（未设置时使用默认昵称），登录后与账号显示名联动 */
const nicknameStore = createNicknameStore();
let playerNickname = nicknameStore.getNickname();

function currentNickname(): string {
  return playerNickname;
}

const DIFFICULTIES: ReadonlyArray<{
  id: BotDifficulty;
  name: string;
  en: string;
  desc: string;
  chassis: ChassisId;
}> = [
  { id: 'easy', name: '简单', en: 'RECRUIT', desc: '瞄准抖动大、反应慢，进入较近才开火，适合熟悉操作。', chassis: 'armored-car' },
  { id: 'normal', name: '普通', en: 'REGULAR', desc: '标准瞄准误差与反应速度，正常交战距离。', chassis: 'medium-tank' },
  { id: 'hard', name: '困难', en: 'VETERAN', desc: '瞄准更准、反应更快，远距离压迫并会绕侧 / 集火。', chassis: 'heavy-tank' },
  { id: 'nightmare', name: '噩梦', en: 'NIGHTMARE', desc: '几乎不失误，提前量精准，远距离持续压制。', chassis: 'heavy-tank' },
];

const HULL_MODE_OPTIONS: readonly HullModeOption[] = [
  {
    id: 'wasd',
    kicker: '底盘控制 1',
    title: 'WSAD 转向驾驶',
    desc: 'W/S 前进后退 · A/D 左右转向',
    keysKind: 'hull-wasd',
  },
  {
    id: 'tracks',
    kicker: '底盘控制 2',
    title: 'WESD 履带分开',
    desc: '左右履带独立驱动：同前直行 · 交叉原地转向',
    keysKind: 'hull-tracks',
  },
];

const TURRET_MODE_OPTIONS: readonly TurretModeOption[] = [
  {
    id: 'mouse',
    kicker: '炮台控制 1',
    title: '鼠标瞄准 · 左键开火',
    desc: '移动鼠标控制炮台转动 · 鼠标开火键开火',
    keysKind: 'turret-mouse',
  },
  {
    id: 'keys',
    kicker: '炮台控制 2',
    title: '双键转动 · 空格开火',
    desc: 'Q 左转 · 右转键随底盘切换：QE（底盘1）/ QA（底盘2）',
    keysKind: 'turret-keys',
  },
];

const BIND_DEFAULT_MESSAGE = '点击任意键位按钮，然后直接按下新按键即可修改；鼠标开火键同样可改。';

const DEFAULT_VOLUMES = { master: 80, sfx: 70, music: 60 } as const;
const QUALITY_LABELS: Readonly<Record<QualityId, string>> = { low: '低', medium: '中', high: '高', ultra: '极致' };
const FPS_LABELS: Readonly<Record<FpsId, string>> = { '60': '60 FPS', '120': '120 FPS', off: '不限' };

interface BindSnapshot {
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
}

interface MenuState {
  screen: ScreenId;
  chassis: ChassisId;
  weapon: WeaponKind;
  /** 副武器（仅中 / 重型坦克的第 2 炮位有效；null = 空置） */
  secondaryWeapon: WeaponKind | null;
  detector: DetectorKind;
  matchPhase: MatchPhase;
  matchElapsed: number;
  matchCountdown: number;
  opponentName: string;
  opponentChassis: ChassisId;
  opponentLevel: number;
  opponentWinRate: number;
  matchMap: MapSummary;
  botDifficulty: BotDifficulty;
  botMapBiome: string;
  botEnemies: number;
  /** AI 作战程序；auto = 每场按难度 / 战场自动分配；custom-* = 本地导入程序 */
  botTactic: 'auto' | BotTacticId | NeuralStyleId | 'neural-mixed' | CustomTacticId;
  botDeploying: boolean;
  volumes: { master: number; sfx: number; music: number };
  muted: boolean;
  quality: QualityId;
  fpsLimit: FpsId;
  showMarkers: boolean;
  cameraFollow: boolean;
  autoAim: boolean;
  mobileMode: MobileAdaptationMode;
  sensitivity: ControlSensitivity;
  hullMode: HullControlMode;
  turretMode: TurretControlMode;
  bindings: KeyBindings;
  mouseFireButton: MouseFireButton;
  capturingAction: ActionId | null;
  capturingMouseFire: boolean;
  prevSnapshot: BindSnapshot | null;
  bindMessage: { text: string; tone: 'info' | 'ok' | 'warn' };
}

function mapMetaOf(biome: string): MapSummary {
  return MAP_SUMMARIES.find((m) => m.biome === biome) ?? MAP_SUMMARIES[0];
}

const initialPlayerControls = loadPlayerControls();
// 把清洗后的键位写回，避免旧方向键数据长期留在本地存档里
savePlayerControls(initialPlayerControls);

const state: MenuState = {
  screen: 'login',
  chassis: 'medium-tank',
  weapon: 'standard-cannon',
  secondaryWeapon: 'machine-gun',
  detector: 'radar',
  matchPhase: 'idle',
  matchElapsed: 0,
  matchCountdown: 0,
  opponentName: '—',
  opponentChassis: 'light-tank',
  opponentLevel: 12,
  opponentWinRate: 60,
  matchMap: mapMetaOf('plains'),
  botDifficulty: 'normal',
  botMapBiome: 'plains',
  botEnemies: 1,
  botTactic: 'auto',
  botDeploying: false,
  volumes: { ...DEFAULT_VOLUMES },
  muted: false,
  quality: 'high',
  fpsLimit: 'off',
  showMarkers: true,
  cameraFollow: true,
  autoAim: initialPlayerControls.autoAim,
  mobileMode: initialPlayerControls.mobileMode,
  sensitivity: { ...initialPlayerControls.sensitivity },
  hullMode: initialPlayerControls.hullMode,
  turretMode: initialPlayerControls.turretMode,
  bindings: initialPlayerControls.bindings,
  mouseFireButton: initialPlayerControls.mouseFireButton,
  capturingAction: null,
  capturingMouseFire: false,
  prevSnapshot: null,
  bindMessage: { text: BIND_DEFAULT_MESSAGE, tone: 'info' },
};

/* ───────────────────────── 生涯数据（真实对局 + 本地记忆） ───────────────────────── */

/** 玩家生涯档案仓库：按当前账号 UID 持久化（游客使用 guest 档） */
const careerStore = createCareerStore();
const careerStatEls = {
  battles: $<HTMLElement>('mn-stat-battles'),
  winrate: $<HTMLElement>('mn-stat-winrate'),
  kills: $<HTMLElement>('mn-stat-kills'),
  streak: $<HTMLElement>('mn-stat-streak'),
};

/** 主界面「生涯数据」栏：总场次 / 胜率 / 击毁 / 最高连胜全部取自真实对局存档 */
function renderCareerStats(): void {
  const stats = careerStore.loadCurrent();
  careerStatEls.battles.textContent = String(stats.battles);
  careerStatEls.winrate.textContent = `${winRatePercent(stats)}%`;
  careerStatEls.kills.textContent = String(stats.kills);
  careerStatEls.streak.textContent = String(stats.bestWinStreak);
}

/* ───────────────────────── 音频：五界面配乐 + 界面音效 ───────────────────────── */

/** 界面 → 配乐曲目（烘焙于 public/assets/menu/audio/<id>.wav） */
const SCREEN_MUSIC: Readonly<Record<ScreenId, MenuMusicId>> = {
  login: 'home',
  home: 'home',
  match: 'match',
  bot: 'bot',
  garage: 'garage',
  settings: 'settings',
};

const audio = new MenuAudio();
const soundBtn = $<HTMLButtonElement>('mn-top-sound');

function syncAudioVolumes(): void {
  audio.setVolumes({
    master: state.volumes.master / 100,
    sfx: state.volumes.sfx / 100,
    music: state.volumes.music / 100,
    muted: state.muted,
  });
}

function sfx(id: MenuSfxId): void {
  audio.playSfx(id);
}

let lastHoverAt = 0;
function hoverSfx(): void {
  const now = performance.now();
  if (now - lastHoverAt < 70) return;
  lastHoverAt = now;
  audio.playSfx('hover');
}

let lastTickAt = 0;
function sliderTickSfx(): void {
  const now = performance.now();
  if (now - lastTickAt < 45) return;
  lastTickAt = now;
  audio.playSfx('tick');
}

function updateSoundButton(): void {
  soundBtn.classList.toggle('is-muted', state.muted);
  soundBtn.classList.toggle('is-locked', !audio.isUnlocked);
  soundBtn.setAttribute('aria-pressed', state.muted ? 'false' : 'true');
  const label = !audio.isUnlocked ? '点击开启声音' : state.muted ? '取消静音' : '静音';
  soundBtn.title = label;
  soundBtn.setAttribute('aria-label', label);
}

/** 首次用户手势解锁 Web Audio：开始当前界面配乐并预加载音效 */
function unlockAudio(): void {
  if (audio.isUnlocked) return;
  void audio
    .unlock()
    .then(() => {
      syncAudioVolumes();
      if (!audio.isUnlocked) {
        updateSoundButton();
        return;
      }
      audio.playMusic(SCREEN_MUSIC[state.screen]);
      updateSoundButton();
      toast('已开启声音 · 界面配乐与音效', 'info');
    })
    .catch(() => {
      updateSoundButton();
    });
  updateSoundButton();
}

/* ───────────────────────── 导航与通用提示 ───────────────────────── */

const navBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.mn-nav-btn[data-screen]'));
const screens = Array.from(document.querySelectorAll<HTMLElement>('.mn-screen[data-screen]'));
const gotoBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-goto]'));
const toastLayer = $<HTMLDivElement>('mn-toasts');
const navMatchBadge = $<HTMLElement>('mn-nav-match-badge');

function isScreenId(value: string | undefined): value is ScreenId {
  return value === 'login' || value === 'home' || value === 'match' || value === 'bot' || value === 'garage' || value === 'settings';
}

function toast(text: string, tone: 'ok' | 'info' | 'warn' = 'info'): void {
  const el = document.createElement('div');
  el.className = `mn-toast ${tone}`;
  const dot = document.createElement('i');
  dot.setAttribute('aria-hidden', 'true');
  const span = document.createElement('span');
  span.textContent = text;
  el.append(dot, span);
  toastLayer.appendChild(el);
  while (toastLayer.children.length > 4) toastLayer.firstElementChild?.remove();
  window.setTimeout(() => {
    el.classList.add('out');
    window.setTimeout(() => el.remove(), 260);
  }, 2400);
}

function goScreen(id: ScreenId): void {
  if (state.screen === id) return;
  // 离开匹配页时取消正在进行的匹配
  if (state.screen === 'match' && onlinePhase !== 'idle') {
    cancelMatch(true);
  }
  // 离开人机部署页时回到配置页
  if (state.screen === 'bot' && state.botDeploying) {
    state.botDeploying = false;
    syncBotUI();
  }
  state.screen = id;
  // 登录界面美术层（loginArt.css）按 body[data-screen] 决定是否隐藏常规顶栏 / 侧栏
  document.body.dataset.screen = id;
  for (const btn of navBtns) {
    const active = btn.dataset.screen === id;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  for (const sec of screens) sec.classList.toggle('is-active', sec.dataset.screen === id);
  if (id === 'match') syncMatchUI();
  if (id === 'bot') syncBotUI();
  if (id === 'garage') syncGarage();
  if (id === 'settings') syncSettingsUI();
  if (id === 'home') {
    syncLoadoutTexts();
    renderCareerStats();
  }
  // 切屏配乐：未解锁时只记录目标曲目，解锁后自动开播；已解锁时交叉淡入淡出
  audio.playMusic(SCREEN_MUSIC[id]);
}

/* ───────────────────────── 真实美术展示绘制 ───────────────────────── */

const radarArt = createMinimapArtTextures();
const heroCanvas = $<HTMLCanvasElement>('mn-hero-canvas');
const garageCanvas = $<HTMLCanvasElement>('mn-garage-canvas');
const matchRadarCanvas = $<HTMLCanvasElement>('mn-match-radar');

interface ShowcaseOptions {
  cx: number;
  cy: number;
  scale: number;
  weaponAngle: number;
  time: number;
  sweepRadius: number;
}

/** 主菜单 / 坦克库大图：雷达扫描扇面 + 回转刻度环 + 当前配置坦克（真实美术） */
function drawShowcase(canvas: HTMLCanvasElement, opts: ShowcaseOptions): void {
  const ctx = ctx2d(canvas);
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // 径向柔光
  const glow = ctx.createRadialGradient(opts.cx, opts.cy, 16, opts.cx, opts.cy, Math.max(w, h) * 0.56);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.14)');
  glow.addColorStop(0.55, 'rgba(56, 189, 248, 0.04)');
  glow.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // 工程网格
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.075)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 22; x < w; x += 28) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 20; y < h; y += 28) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();

  const r = opts.sweepRadius;
  // 慢转雷达扫描扇面
  const half = (r * MINIMAP_SWEEP_ART.size) / 2 / MINIMAP_SWEEP_ART.effectiveRadius;
  ctx.save();
  ctx.translate(opts.cx, opts.cy);
  ctx.rotate(opts.time * 0.5);
  ctx.globalAlpha = 0.55;
  ctx.drawImage(radarArt.sweep, -half, -half, half * 2, half * 2);
  ctx.restore();

  // 回转刻度环 + 内圈虚线
  ctx.save();
  ctx.translate(opts.cx, opts.cy);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  for (let i = 0; i < 36; i += 1) {
    const a = (i / 36) * Math.PI * 2 + opts.time * 0.05;
    const long = i % 3 === 0;
    const r0 = r - (long ? 9 : 5);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
  ctx.setLineDash([3, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 当前配置坦克：车体 → 转动平台 → 探测器 → 武器（绕主接口枢轴摆动）
  const model = CHASSIS_MODELS[state.chassis];
  const iface = model.interfaces[0];
  const pivotX = opts.cx + iface.x * opts.scale;
  const pivotY = opts.cy + iface.y * opts.scale;

  paintChassis(ctx, state.chassis, {
    centerX: opts.cx,
    centerY: opts.cy,
    scale: opts.scale,
    rotation: 0,
    includePlatform: false,
  });
  paintTurretPlatform(ctx, state.chassis, {
    centerX: opts.cx,
    centerY: opts.cy,
    scale: opts.scale,
    rotation: 0,
    platformRotation: 0,
  });
  paintDetectorOnPlatform(ctx, state.chassis, state.detector, {
    centerX: opts.cx,
    centerY: opts.cy,
    scale: opts.scale,
    rotation: 0,
    platformRotation: 0,
    glow: 0.65 + 0.35 * Math.sin(opts.time * 4.2),
  });
  paintWeapon(ctx, state.weapon, {
    centerX: pivotX,
    centerY: pivotY,
    scale: opts.scale,
    rotation: opts.weaponAngle,
    recoil: 0,
  });
}

/** 对阵卡小图：当前/对手底盘 + 武器 + 探测器（朝向 +X，敌方用 CSS 镜像翻转） */
function drawMiniTank(
  canvas: HTMLCanvasElement,
  chassis: ChassisId,
  weapon: WeaponKind,
  secondaryWeapon: WeaponKind | null,
  detector: DetectorKind,
  angle: number,
): void {
  const ctx = ctx2d(canvas);
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w / 2, h / 2, 8, w / 2, h / 2, w * 0.62);
  glow.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
  glow.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const scale = 1.0;
  const model = CHASSIS_MODELS[chassis];
  const iface = model.interfaces[0];

  paintChassis(ctx, chassis, { centerX: cx, centerY: cy, scale, rotation: 0, includePlatform: false });
  paintTurretPlatform(ctx, chassis, { centerX: cx, centerY: cy, scale, rotation: 0, platformRotation: 0 });
  paintDetectorOnPlatform(ctx, chassis, detector, {
    centerX: cx,
    centerY: cy,
    scale,
    rotation: 0,
    platformRotation: 0,
    glow: 0.9,
  });
  paintWeapon(ctx, weapon, {
    centerX: cx + iface.x * scale,
    centerY: cy + iface.y * scale,
    scale,
    rotation: angle,
    recoil: 0,
  });
  // 副武器画在第 2 个原生接口（中 / 重型坦克的小座圈）上，尺寸按接口倍率缩小
  const subIface = secondaryWeapon ? model.interfaces[1] : undefined;
  if (secondaryWeapon && subIface) {
    paintWeapon(ctx, secondaryWeapon, {
      centerX: cx + subIface.x * scale,
      centerY: cy + subIface.y * scale,
      scale: scale * subIface.sizeScale,
      rotation: angle,
      recoil: 0,
    });
  }
}

/** 匹配搜索中的雷达动画（网格 + 距离环 + 旋转扫描 + 候选目标闪烁点） */
function drawMatchRadar(time: number): void {
  const ctx = ctx2d(matchRadarCanvas);
  const w = matchRadarCanvas.width;
  const h = matchRadarCanvas.height;
  const cx = w / 2;
  const cy = h / 2;
  ctx.clearRect(0, 0, w, h);

  const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, w * 0.7);
  bg.addColorStop(0, '#0a1a2e');
  bg.addColorStop(1, MINIMAP_ART_PALETTE.void);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 网格平铺块
  ctx.save();
  ctx.globalAlpha = 0.45;
  for (let y = 0; y < h; y += 60) {
    for (let x = 0; x < w; x += 60) ctx.drawImage(radarArt.grid, x, y, 60, 60);
  }
  ctx.restore();

  // 同心距离环
  ctx.save();
  ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.gridLine, 0.2);
  ctx.lineWidth = 1;
  for (const r of [40, 74, 108]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // 旋转扫描扇面
  const range = 118;
  const half = (range * MINIMAP_SWEEP_ART.size) / 2 / MINIMAP_SWEEP_ART.effectiveRadius;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(time * 2.2);
  ctx.drawImage(radarArt.sweep, -half, -half, half * 2, half * 2);
  ctx.restore();

  // 候选目标闪烁回波
  const blips: ReadonlyArray<readonly [number, number, number]> = [
    [-0.6, 62, 0.3],
    [0.8, 86, 1.1],
    [2.2, 52, 0.6],
    [-1.8, 94, 1.7],
    [1.5, 34, 2.4],
  ];
  for (const [angle, dist, phase] of blips) {
    const k = (time * 0.9 + phase) % 1;
    const alpha = k < 0.5 ? k * 2 : (1 - k) * 2;
    const x = cx + Math.cos(angle) * dist;
    const y = cy + Math.sin(angle) * dist;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha) * 0.9;
    ctx.fillStyle = MINIMAP_ART_PALETTE.sweepLight;
    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.sweep, 0.8);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, 5 + k * 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 中心我方标记 + 准星
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.5 + 0.3 * Math.sin(time * 0.9));
  ctx.drawImage(radarArt.player, -12, -12, 24, 24);
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.translate(cx, cy);
  ctx.rotate(-time * 0.7);
  ctx.drawImage(radarArt.reticle, -15, -15, 30, 30);
  ctx.restore();
}

/* ───────────────────────── 配置同步（主菜单 / 匹配 / 人机 / 坦克库） ───────────────────────── */

const homeLoadout = $<HTMLParagraphElement>('mn-home-loadout');
const homeTags = $<HTMLDivElement>('mn-hero-tags');
const matchLoadout = $<HTMLElement>('mn-match-loadout');
const botLoadoutText = $<HTMLParagraphElement>('mn-bot-loadout-text');
const garageSummary = $<HTMLParagraphElement>('mn-garage-summary');

function syncLoadoutTexts(): void {
  const c = CHASSIS_MODELS[state.chassis];
  const w = WEAPON_CATALOG[state.weapon];
  const secondary = state.secondaryWeapon ? WEAPON_CATALOG[state.secondaryWeapon] : null;
  const d = DETECTOR_ART_MODELS[state.detector];
  const text = `${c.name} · ${w.name}${secondary ? ` + ${secondary.name}` : ''} · ${d.name}`;
  homeLoadout.textContent = `当前配置：${text}`;
  matchLoadout.textContent = text;
  botLoadoutText.textContent = text;
  garageSummary.textContent = `当前配置：${text} · 底盘识别色 ${c.accentName} ${c.accent.toUpperCase()}`;

  homeTags.replaceChildren();
  const chips: ReadonlyArray<readonly [string, string]> = [
    [`${c.name} · ${c.nameEn}`, c.accent],
    [`${w.name} · ${w.caliberMm} mm`, WEAPON_ACCENT_COLORS[state.weapon]],
    ...(secondary ? [[`副 · ${secondary.name} · ${secondary.caliberMm} mm`, WEAPON_ACCENT_COLORS[state.secondaryWeapon!]] as const] : []),
    [d.name, d.accent],
  ];
  for (const [label, color] of chips) {
    const chip = document.createElement('span');
    chip.className = 'mn-chip';
    chip.style.setProperty('--c', color);
    chip.textContent = label;
    homeTags.appendChild(chip);
  }
}

/* ───────────────────────── 进入战斗地图 ───────────────────────── */

/** 生成进入战斗地图的链接：携带当前坦克库配装、指定战场、战斗会话 ID 与人机参数 */
function battleLaunchUrl(biome: string, extra?: Readonly<Record<string, string>>): string {
  const params = new URLSearchParams({
    chassis: state.chassis,
    weapon: state.weapon,
    detector: state.detector,
    map: biome,
    nick: currentNickname(),
  });
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  // 出战车库在进入战场前已经选定；战斗页只在该车库内选择首台坦克
  params.set('garage', activeGarageId);
  // 每场战斗一个独立会话 ID：战斗页据此弹出首台坦克选择；刷新页面沿用同一场锁定
  params.set('battle', `battle-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`);
  // 有副炮位的底盘总是传入 weapon2：空字符串表示玩家明确选择空置，避免 beta 页面回填默认副武器
  if (hasSecondarySlot(state.chassis)) {
    params.set('weapon2', state.secondaryWeapon ?? '');
  }
  const from = new URLSearchParams(location.search).get('from');
  if (from) params.set('from', from);
  // 本地版：战斗页继续携带 local=1，保持本地模式与返回入口
  if (LOCAL_MODE) params.set('local', '1');
  return withEmbedParams(`./beta.html?${params.toString()}#battle`);
}

/** 进入战斗地图 */
function enterBattle(biome: string, extra?: Readonly<Record<string, string>>): void {
  // 切战前主动停掉菜单配乐，避免与新战斗音乐叠加
  audio.stopMusic(0.12);
  const url = battleLaunchUrl(biome, extra);
  // 手机竖屏：点击即全屏锁定横屏，用内嵌战斗壳避免跳转丢失用户手势
  if (shouldUseBattleShell() && openBattleShell(url, { onClose: () => audio.playMusic(SCREEN_MUSIC[state.screen]) })) {
    return;
  }
  window.location.href = url;
}

/** 空闲预取战斗页的脚本 / 样式；配合 Service Worker 缓存后，点击「进入战场」可近乎秒开 */
let battlePrefetchStarted = false;
function prefetchBattleAssets(): void {
  if (battlePrefetchStarted) return;
  battlePrefetchStarted = true;
  const run = async (): Promise<void> => {
    await waitForGameServiceWorker(6000);
    try {
      const betaUrl = new URL('./beta.html', window.location.href);
      const response = await fetch(betaUrl.href, { credentials: 'same-origin' });
      if (!response.ok) return;
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const urls = new Set<string>();
      for (const el of doc.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]')) {
        const attr = el.getAttribute('src') || el.getAttribute('href');
        if (!attr || attr.startsWith('data:')) continue;
        const url = new URL(attr, betaUrl);
        if (url.origin === window.location.origin) urls.add(url.href);
      }
      for (const url of urls) fetch(url, { credentials: 'same-origin' }).catch(() => {});
    } catch {
      /* 预取失败不影响正常进入战斗 */
    }
  };
  window.setTimeout(() => void run(), 1800);
}

// 菜单页卸载时停掉配乐并释放音频监听，避免与下一页面（战斗 / 平台）的音乐叠音
window.addEventListener(
  'pagehide',
  () => {
    audio.stopMusic(0.03);
    audio.dispose();
  },
  { once: true },
);

/* ───────────────────────── 匹配对战 ───────────────────────── */

const matchPanels = Array.from(document.querySelectorAll<HTMLElement>('.mn-match-panel'));
const matchStartBtn = $<HTMLButtonElement>('mn-match-start');
const matchCancelBtn = $<HTMLButtonElement>('mn-match-cancel');
const matchElapsedEl = $<HTMLElement>('mn-match-elapsed');
const matchEnterBtn = $<HTMLButtonElement>('mn-match-enter');
const matchLeaveBtn = $<HTMLButtonElement>('mn-match-leave');
const matchCountEl = $<HTMLParagraphElement>('mn-match-count');
const matchReadyEl = $<HTMLParagraphElement>('mn-match-ready');
const matchPlayerCanvas = $<HTMLCanvasElement>('mn-match-player-canvas');
const matchEnemyCanvas = $<HTMLCanvasElement>('mn-match-enemy-canvas');
const matchPlayerName = $<HTMLElement>('mn-match-player-name');
const matchPlayerMeta = $<HTMLParagraphElement>('mn-match-player-meta');
const matchEnemyName = $<HTMLElement>('mn-match-enemy-name');
const matchEnemyMeta = $<HTMLParagraphElement>('mn-match-enemy-meta');
const matchMapName = $<HTMLElement>('mn-match-map-name');
const matchMapSub = $<HTMLElement>('mn-match-map-sub');
const onlineStatusEl = $<HTMLElement>('mn-online-status');
const onlineWaitStatusEl = $<HTMLElement>('mn-online-wait-status');
const onlineRoomCodeEl = $<HTMLElement>('mn-online-room-code');
const onlineCodeInput = $<HTMLInputElement>('mn-online-code');
const onlineJoinBtn = $<HTMLButtonElement>('mn-online-join');
const onlineCreateBtn = $<HTMLButtonElement>('mn-online-create');
const onlineCopyCodeBtn = $<HTMLButtonElement>('mn-online-copy-code');
const onlineCopyLinkBtn = $<HTMLButtonElement>('mn-online-copy-link');
const onlineCancelBtn = $<HTMLButtonElement>('mn-online-cancel');

/** 本地版联机页：不加载任何联机模块，只显示「需要联网」提示 */
const localOfflinePanel = document.createElement('div');
localOfflinePanel.className = 'mn-match-panel mn-local-offline';
localOfflinePanel.hidden = true;
localOfflinePanel.innerHTML = `
  <div class="mn-match-icon" aria-hidden="true">
    <svg viewBox="0 0 48 48" width="44" height="44" fill="none">
      <rect x="12" y="21" width="24" height="18" rx="4" stroke="currentColor" stroke-width="2.2" />
      <path d="M18 21v-5a6 6 0 0 1 12 0v5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
      <circle cx="24" cy="29" r="2.4" fill="currentColor" />
      <path d="M24 31.4v3.4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
    </svg>
  </div>
  <h3>本地版无法联机</h3>
  <p>当前是本地离线版本，只能进行人机对战。联机对战需要联网，请使用在线版。</p>
  <p class="mn-online-status is-error">未连接公共信令 · 需要联网</p>
  <div class="mn-btn-row">
    <button type="button" class="mn-btn primary" id="mn-local-goto-bot">去玩人机对战</button>
  </div>
`;
document.querySelector('.mn-match')?.appendChild(localOfflinePanel);
localOfflinePanel.querySelector('#mn-local-goto-bot')?.addEventListener('click', () => goScreen('bot'));

/** 联机大厅阶段：与旧的模拟匹配状态分开维护 */
let onlinePhase: OnlinePhase = 'idle';


function syncMatchUI(): void {
  if (LOCAL_MODE) {
    for (const panel of matchPanels) panel.hidden = true;
    localOfflinePanel.hidden = false;
    navMatchBadge.hidden = true;
    return;
  }
  const visiblePhase =
    onlinePhase === 'waiting' ? 'waiting' : state.matchPhase === 'ready' ? 'found' : state.matchPhase;
  for (const panel of matchPanels) panel.hidden = panel.dataset.phase !== visiblePhase;
  navMatchBadge.hidden = onlinePhase !== 'searching' && state.matchPhase !== 'searching';

  if (state.matchPhase === 'found' || state.matchPhase === 'ready') {
    const c = CHASSIS_MODELS[state.chassis];
    const w = WEAPON_CATALOG[state.weapon];
    const d = DETECTOR_ART_MODELS[state.detector];
    const oc = CHASSIS_MODELS[state.opponentChassis];
    matchPlayerName.textContent = currentNickname();
    matchPlayerMeta.textContent = `Lv.12 · ${c.name} · ${w.name} · ${d.name}`;
    matchEnemyName.textContent = state.opponentName;
    matchEnemyMeta.textContent = `Lv.${state.opponentLevel} · ${oc.name} · 胜率 ${state.opponentWinRate}%`;
    matchMapName.textContent = state.matchMap.name;
    matchMapSub.textContent = `${state.matchMap.subtitle} · 1v1`;
    drawMiniTank(matchPlayerCanvas, state.chassis, state.weapon, state.secondaryWeapon, state.detector, -0.14);
    drawMiniTank(matchEnemyCanvas, state.opponentChassis, 'standard-cannon', null, 'radar', -0.14);

    const ready = state.matchPhase === 'ready';
    matchReadyEl.hidden = !ready;
    matchCountEl.hidden = ready;
    matchEnterBtn.disabled = false;
    matchEnterBtn.textContent = ready ? '进入战场' : '立即进入';
    if (!ready) matchCountEl.textContent = `${Math.max(1, Math.ceil(state.matchCountdown))} 秒后准备就绪`;
  }
}

function startMatch(): void {
  void ensureLobby().then((instance) => instance?.startQuickMatch());
}

function cancelMatch(silent = false): void {
  state.matchElapsed = 0;
  state.matchCountdown = 0;
  lobby?.cancel(silent);
}

function enterMatch(): void {
  if (state.matchPhase !== 'found' && state.matchPhase !== 'ready') return;
  sfx('ready');
  toast('正在进入战场…', 'ok');
  enterBattle(state.matchMap.biome);
}

/* ───────────────────────── 联机大厅（P2P） ───────────────────────── */

function currentOnlineNick(): string {
  return currentNickname();
}

function setOnlineStatus(text: string, tone: 'muted' | 'ok' | 'error' = 'muted'): void {
  onlineStatusEl.textContent = text;
  onlineStatusEl.classList.toggle('is-ok', tone === 'ok');
  onlineStatusEl.classList.toggle('is-error', tone === 'error');
}

function setOnlineWaitStatus(text: string, tone: 'muted' | 'ok' | 'error' = 'muted'): void {
  onlineWaitStatusEl.textContent = text;
  onlineWaitStatusEl.classList.toggle('is-ok', tone === 'ok');
  onlineWaitStatusEl.classList.toggle('is-error', tone === 'error');
}

function makeTankSeed(): string {
  const bytes = new Uint8Array(4);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function launchOnlineBattle(code: string, role: 'host' | 'guest', opponentNick?: string): void {
  const params = new URLSearchParams({
    online: '1',
    code,
    role,
    seed: makeTankSeed(),
    map: 'desert',
    nick: currentNickname(),
  });
  const opp = normalizeNickname(opponentNick ?? '');
  if (opp) {
    params.set('opp', opp);
    state.opponentName = opp;
  }
  const from = new URLSearchParams(location.search).get('from');
  if (from) params.set('from', from);
  audio.stopMusic(0.12);
  const url = withEmbedParams(`./beta.html?${params.toString()}`);
  if (shouldUseBattleShell() && openBattleShell(url, { onClose: () => audio.playMusic(SCREEN_MUSIC[state.screen]) })) {
    return;
  }
  window.location.href = url;
}

async function copyToClipboard(text: string, message: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(message, 'ok');
    return;
  } catch {
    /* 回退 */
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.top = '-999px';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  toast(ok ? message : '复制失败，请手动复制', ok ? 'ok' : 'warn');
}

let lobby: TankOnlineLobby | null = null;
let lobbyLoading: Promise<TankOnlineLobby | null> | null = null;

/**
 * 懒加载联机大厅：
 * - 在线版首次点击联机入口时才加载 onlineLobby 与 Trystero 相关代码；
 * - 本地版直接返回 null，并提示「无法联机，需要联网」。
 */
function ensureLobby(): Promise<TankOnlineLobby | null> {
  if (LOCAL_MODE) {
    toast('本地版无法联机 · 联机需要联网（请使用在线版）', 'warn');
    return Promise.resolve(null);
  }
  if (lobby) return Promise.resolve(lobby);
  if (!lobbyLoading) {
    lobbyLoading = import('./onlineLobby')
      .then(({ TankOnlineLobby: Ctor }) => {
        lobby = new Ctor({
          getNick: currentOnlineNick,
          onPhaseChange: (phase) => {
            onlinePhase = phase;
            if (phase === 'searching') {
              state.matchPhase = 'searching';
              state.matchElapsed = 0;
              state.matchCountdown = 0;
              matchElapsedEl.textContent = '00:00';
            } else if (phase === 'idle') {
              state.matchPhase = 'idle';
            }
            syncMatchUI();
          },
          onStatus: setOnlineStatus,
          onWaitStatus: setOnlineWaitStatus,
          onRoomCode: (code) => {
            onlineRoomCodeEl.textContent = code || '------';
          },
          onToast: toast,
          onLaunch: launchOnlineBattle,
        });
        return lobby;
      })
      .catch((error) => {
        lobbyLoading = null;
        console.error('[menu] 联机模块加载失败', error);
        toast('联机模块加载失败，请检查网络后重试', 'warn');
        return null;
      });
  }
  return lobbyLoading;
}

onlineJoinBtn.addEventListener('click', () => {
  void ensureLobby().then((instance) => instance?.joinRoom(onlineCodeInput.value));
});
onlineCreateBtn.addEventListener('click', () => {
  void ensureLobby().then((instance) => instance?.createRoom());
});
onlineCopyCodeBtn.addEventListener('click', () => {
  const code = onlineRoomCodeEl.textContent?.trim() || '';
  if (code && code !== '------') void copyToClipboard(code, '房间码已复制');
});
onlineCopyLinkBtn.addEventListener('click', () => {
  const code = onlineRoomCodeEl.textContent?.trim() || '';
  const instance = lobby;
  if (code && code !== '------' && instance) void copyToClipboard(instance.inviteLinkForCode(code), '邀请链接已复制');
});
onlineCancelBtn.addEventListener('click', () => cancelMatch());
onlineCodeInput.addEventListener('input', () => {
  const clean = normalizeTankCode(onlineCodeInput.value);
  if (onlineCodeInput.value !== clean) onlineCodeInput.value = clean;
  onlineJoinBtn.disabled = clean.length !== 6;
});
onlineCodeInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && normalizeTankCode(onlineCodeInput.value).length === 6) {
    void ensureLobby().then((instance) => instance?.joinRoom(onlineCodeInput.value));
  }
});
onlineJoinBtn.disabled = true;

/* ───────────────────────── 人机对战 ───────────────────────── */

const botConfigEl = $<HTMLDivElement>('mn-bot-config');
const botDeployEl = $<HTMLDivElement>('mn-bot-deploy');
const botDifficultyEl = $<HTMLDivElement>('mn-bot-difficulty');
const botTacticsEl = $<HTMLDivElement>('mn-bot-tactics');
const botTacticDescEl = $<HTMLParagraphElement>('mn-bot-tactic-desc');
const botMapsEl = $<HTMLDivElement>('mn-bot-maps');
const botEnemiesEl = $<HTMLDivElement>('mn-bot-enemies');
const botStartBtn = $<HTMLButtonElement>('mn-bot-start');
const botBackBtn = $<HTMLButtonElement>('mn-bot-back');
const botPlayerCanvas = $<HTMLCanvasElement>('mn-bot-player-canvas');
const botEnemyCanvas = $<HTMLCanvasElement>('mn-bot-enemy-canvas');
const botPlayerName = $<HTMLElement>('mn-bot-player-name');
const botPlayerMeta = $<HTMLParagraphElement>('mn-bot-player-meta');
const botEnemyName = $<HTMLElement>('mn-bot-enemy-name');
const botEnemyMeta = $<HTMLParagraphElement>('mn-bot-enemy-meta');
const botMapName = $<HTMLElement>('mn-bot-map-name');
const botMapSub = $<HTMLElement>('mn-bot-map-sub');
const botBrief = $<HTMLDListElement>('mn-bot-brief');
const botTacticImportBtn = $<HTMLButtonElement>('mn-bot-tactic-import');
const botTacticTemplateBtn = $<HTMLButtonElement>('mn-bot-tactic-template');
const botTacticFileInput = $<HTMLInputElement>('mn-bot-tactic-file');
const botTacticImportHint = $<HTMLParagraphElement>('mn-bot-tactic-import-hint');

type NeuralProgramId = NeuralStyleId | 'neural-mixed';

function isNeuralProgramId(value: string): value is NeuralProgramId {
  return value === 'neural-mixed' || isNeuralStyleId(value);
}

function neuralStyleOfProgram(value: string): NeuralStyleDef | null {
  return isNeuralStyleId(value) ? NEURAL_STYLES.find((style) => style.id === value) ?? null : null;
}

function neuralProgressText(style: NeuralStyleDef): string {
  const progress = getNeuralStyleProgress(style.id);
  if (progress.episodes === 0) return '尚未挑战 · 每场胜负都会更新它的网络';
  return `已挑战 ${progress.episodes} 场 · 胜率 ${(neuralWinRate(progress) * 100).toFixed(0)}% · 上次 ${progress.lastReward > 0 ? '胜利' : progress.lastReward < 0 ? '失败' : '平局'}`;
}

function currentDifficulty(): (typeof DIFFICULTIES)[number] {
  return DIFFICULTIES.find((d) => d.id === state.botDifficulty) ?? DIFFICULTIES[1];
}

/** 生成一个作战程序选择按钮（内置 / 本地导入共用） */
function appendTacticChoice(definition: BotTacticDef, custom: boolean): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = custom ? 'mn-tactic custom' : 'mn-tactic';
  btn.dataset.tactic = definition.id;
  btn.textContent = custom ? `本地 · ${definition.name}` : definition.name;
  btn.title = custom
    ? `${definition.description}\n${TACTIC_PROGRAM_LABEL} · ID ${definition.id}`
    : definition.description;
  btn.addEventListener('click', () => {
    if (state.botTactic === definition.id) return;
    state.botTactic = definition.id as MenuState['botTactic'];
    syncBotUI();
    sfx('select');
    toast(`AI 作战程序 · ${definition.name}`, 'info');
  });
  botTacticsEl.appendChild(btn);
  return btn;
}

function refreshTacticImportHint(): void {
  const { programs } = loadCustomTacticPrograms();
  botTacticImportHint.textContent =
    `${TACTIC_PROGRAM_LABEL} · 已导入 ${programs.length}/${MAX_CUSTOM_TACTICS} 个本地程序`
    + ' · 仅读取声明式 JSON，不执行任何代码';
}

async function importBotTacticFile(file: File): Promise<void> {
  const { definition } = await readTacticProgramFile(file);
  // 先保存（超上限 / 存储不可用会抛错），成功后再注册并切换到该程序
  saveCustomTacticProgram(definition);
  registerBotTactic(definition);
  botTacticsEl.querySelector<HTMLButtonElement>(`button[data-tactic="${definition.id}"]`)?.remove();
  appendTacticChoice(definition, true);
  state.botTactic = definition.id as MenuState['botTactic'];
  refreshTacticImportHint();
  syncBotUI();
  sfx('select');
  toast(`已导入作战程序 · ${definition.name}`, 'ok');
}

function downloadTacticTemplate(): void {
  const blob = new Blob([createTacticProgramTemplate()], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tactic-program-template.json';
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已下载作战程序协议模板', 'ok');
}

function bindTacticImport(): void {
  botTacticImportBtn.addEventListener('click', () => botTacticFileInput.click());
  botTacticTemplateBtn.addEventListener('click', downloadTacticTemplate);
  botTacticFileInput.addEventListener('change', () => {
    const file = botTacticFileInput.files?.[0] ?? null;
    botTacticFileInput.value = '';
    if (!file) return;
    void importBotTacticFile(file).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      toast(`作战程序导入失败：${message}`, 'warn');
    });
  });
  refreshTacticImportHint();
}

function buildBotConfig(): void {
  const autoBtn = document.createElement('button');
  autoBtn.type = 'button';
  autoBtn.className = 'mn-tactic';
  autoBtn.dataset.tactic = 'auto';
  autoBtn.append(document.createTextNode('自动'));
  autoBtn.title = '按难度与战场自动分配作战程序';
  autoBtn.addEventListener('click', () => {
    if (state.botTactic === 'auto') return;
    state.botTactic = 'auto';
    syncBotUI();
    sfx('select');
    toast('AI 作战程序 · 自动分配', 'info');
  });
  botTacticsEl.appendChild(autoBtn);
  for (const tactic of BOT_TACTICS) appendTacticChoice(tactic, false);

  // 神经网络 AI：每个风格有独立网络与本地训练进度
  const mixedBtn = document.createElement('button');
  mixedBtn.type = 'button';
  mixedBtn.className = 'mn-tactic';
  mixedBtn.dataset.tactic = 'neural-mixed';
  mixedBtn.textContent = '神经网络 · 混合';
  mixedBtn.title = '2v2 / 3v3 时轮换使用不同风格的神经网络 AI';
  mixedBtn.addEventListener('click', () => {
    if (state.botTactic === 'neural-mixed') return;
    state.botTactic = 'neural-mixed';
    syncBotUI();
    sfx('select');
    toast('AI 作战程序 · 神经网络混合风格', 'info');
  });
  botTacticsEl.appendChild(mixedBtn);
  for (const style of NEURAL_STYLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mn-tactic';
    btn.dataset.tactic = style.id;
    btn.textContent = `神经网络 · ${style.name}`;
    btn.title = style.description;
    btn.addEventListener('click', () => {
      if (state.botTactic === style.id) return;
      state.botTactic = style.id;
      syncBotUI();
      sfx('select');
      toast(`神经网络 AI · ${style.name}`, 'info');
    });
    botTacticsEl.appendChild(btn);
  }

  // 本地导入的作战程序（TA-TACTIC/1）：启动时重新校验并注册，随后加入选择列表
  for (const customTactic of registerStoredCustomTactics()) {
    appendTacticChoice(customTactic, true);
  }
  bindTacticImport();

  for (const diff of DIFFICULTIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mn-choice';
    btn.dataset.difficulty = diff.id;
    const title = document.createElement('strong');
    title.append(diff.name);
    const em = document.createElement('em');
    em.textContent = diff.en;
    title.appendChild(em);
    const desc = document.createElement('small');
    desc.textContent = diff.desc;
    btn.append(title, desc);
    btn.addEventListener('click', () => {
      if (state.botDifficulty === diff.id) return;
      state.botDifficulty = diff.id;
      syncBotUI();
      sfx('select');
      toast(`AI 难度 · ${diff.name}`, 'info');
    });
    botDifficultyEl.appendChild(btn);
  }

  for (const meta of MAP_SUMMARIES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mn-map';
    btn.dataset.biome = meta.biome;
    const title = document.createElement('strong');
    title.textContent = meta.name;
    const sub = document.createElement('small');
    sub.textContent = meta.subtitle;
    btn.append(title, sub);
    btn.addEventListener('click', () => {
      if (state.botMapBiome === meta.biome) return;
      state.botMapBiome = meta.biome;
      syncBotUI();
      sfx('select');
      toast(`战场地图 · ${meta.name} · ${meta.subtitle}`, 'info');
    });
    botMapsEl.appendChild(btn);
  }

  botEnemiesEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-count]');
    if (!btn) return;
    const count = Number(btn.dataset.count) || 1;
    if (state.botEnemies === count) return;
    state.botEnemies = count;
    syncBotUI();
    sfx('toggle-on');
    toast(`战斗规模 · ${count}v${count}（我方含你共 ${count} 辆）`, 'info');
  });
}

function fillBotDeploy(): void {
  const diff = currentDifficulty();
  const map = mapMetaOf(state.botMapBiome);
  const c = CHASSIS_MODELS[state.chassis];
  const w = WEAPON_CATALOG[state.weapon];
  const d = DETECTOR_ART_MODELS[state.detector];
  const aiChassis = CHASSIS_MODELS[diff.chassis];

  botPlayerName.textContent = currentNickname();
  botPlayerMeta.textContent = `${c.name} · ${w.name} · ${d.name}`;
  botEnemyName.textContent = `${diff.name} AI`;
  botEnemyMeta.textContent = `${aiChassis.name} × ${state.botEnemies} · ${diff.en}`;
  botMapName.textContent = map.name;
  botMapSub.textContent = map.subtitle;
  drawMiniTank(botPlayerCanvas, state.chassis, state.weapon, state.secondaryWeapon, state.detector, -0.14);
  drawMiniTank(botEnemyCanvas, diff.chassis, 'standard-cannon', null, 'radar', -0.14);

  const neuralStyle = neuralStyleOfProgram(state.botTactic);
  const program = findBotTactic(state.botTactic);
  const tacticName =
    state.botTactic === 'auto'
      ? '自动分配'
      : state.botTactic === 'neural-mixed'
        ? '神经网络 · 混合风格'
        : neuralStyle
          ? `神经网络 · ${neuralStyle.name}`
          : program
            ? `${program.id.startsWith('custom-') ? '本地 · ' : ''}${program.name}`
            : '—';
  const rows: Array<readonly [string, string]> = [
    ['AI 难度', `${diff.name} · ${diff.en}`],
    ['AI 作战程序', tacticName],
    ['战场地图', `${map.name} · ${map.subtitle}`],
    ['战斗规模', `${state.botEnemies}v${state.botEnemies} · 我方含你 ${state.botEnemies} 辆`],
    ['我方配置', `${c.name} · ${w.name}`],
    ['转盘探测器', d.name],
    ['胜负规则', '击毁敌方基地即获胜'],
  ];
  if (neuralStyle) rows.push(['神经网络进度', neuralProgressText(neuralStyle)]);
  else if (state.botTactic === 'neural-mixed') rows.push(['神经网络进度', '混合风格会分别加载 5 套独立网络']);
  else if (program?.id.startsWith('custom-')) rows.push(['作战程序协议', `${TACTIC_PROGRAM_LABEL} · 本地导入`]);
  botBrief.replaceChildren();
  for (const [k, v] of rows) {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    row.append(dt, dd);
    botBrief.appendChild(row);
  }
}

function syncBotUI(): void {
  botConfigEl.hidden = state.botDeploying;
  botDeployEl.hidden = !state.botDeploying;
  for (const btn of botTacticsEl.querySelectorAll<HTMLButtonElement>('.mn-tactic')) {
    const id = btn.dataset.tactic;
    const on = id === state.botTactic;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const neuralStyle = neuralStyleOfProgram(state.botTactic);
  const program = findBotTactic(state.botTactic);
  botTacticDescEl.textContent =
    state.botTactic === 'auto'
      ? '自动：由战场与难度分配作战程序（每场按会话种子变化）'
      : state.botTactic === 'neural-mixed'
        ? '神经网络 · 混合：2v2 / 3v3 会轮换加载侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者，每种风格独立学习。'
        : neuralStyle
          ? `${neuralStyle.description} ${neuralProgressText(neuralStyle)}`
          : program
            ? `${program.description}${program.id.startsWith('custom-') ? `（本地作战程序 · ${TACTIC_PROGRAM_LABEL}）` : ''}`
            : '—';
  for (const btn of botDifficultyEl.querySelectorAll<HTMLButtonElement>('.mn-choice')) {
    const on = btn.dataset.difficulty === state.botDifficulty;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const btn of botMapsEl.querySelectorAll<HTMLButtonElement>('.mn-map')) {
    const on = btn.dataset.biome === state.botMapBiome;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const btn of botEnemiesEl.querySelectorAll<HTMLButtonElement>('button[data-count]')) {
    btn.classList.toggle('active', Number(btn.dataset.count) === state.botEnemies);
  }
  if (state.botDeploying) fillBotDeploy();
}

/* ───────────────────────── 坦克库 ───────────────────────── */

const pickChassis = $<HTMLDivElement>('mn-pick-chassis');
const pickWeapons = $<HTMLDivElement>('mn-pick-weapons');
const pickSecondary = $<HTMLDivElement>('mn-pick-secondary');
const pickDetectors = $<HTMLDivElement>('mn-pick-detectors');

/** 该底盘是否有副炮位（中 / 重型坦克的第 2 炮位；装甲车 / 轻坦只有 1 个炮位） */
function hasSecondarySlot(chassis: ChassisId): boolean {
  return getChassisSlotCount(chassis) >= 2;
}

/**
 * 副炮位小座圈能否安装该武器：与桥接层同一质量口径（炮塔座 1t + 武器质量 ≤ 主接口上限 × 0.5）。
 * 返回 false 只代表物理装不下，不代表规则禁用；同口径武器在能承载的底盘上仍可自由选择。
 */
function secondaryWeaponAllowed(chassis: ChassisId, weapon: WeaponKind | null): boolean {
  if (weapon === null) return true;
  if (!hasSecondarySlot(chassis)) return false;
  const mass = 1 + WEAPON_CATALOG[weapon].mass;
  const maxMass = MOBILITY_PROFILES[chassis].maxTurretMass * SUB_TURRET_MASS_RATIO;
  return mass <= maxMass + 1e-9;
}

function createPickCard(accent: string, canvas: HTMLCanvasElement, name: string, en: string, note: string): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mn-pick-card';
  btn.style.setProperty('--accent', accent);

  const nameEl = document.createElement('span');
  nameEl.className = 'mn-pick-name';
  nameEl.append(name);
  const enEl = document.createElement('em');
  enEl.textContent = en;
  nameEl.appendChild(enEl);

  const noteEl = document.createElement('span');
  noteEl.className = 'mn-pick-note';
  noteEl.textContent = note;

  btn.append(canvas, nameEl, noteEl);
  return btn;
}

function buildGarage(): void {
  for (const id of CHASSIS_ORDER) {
    const m = CHASSIS_MODELS[id];
    const cv = document.createElement('canvas');
    cv.width = 200;
    cv.height = 120;
    cv.setAttribute('aria-hidden', 'true');
    paintChassis(ctx2d(cv), id, { centerX: 100, centerY: 60, scale: 1.12, rotation: 0 });
    const btn = createPickCard(m.accent, cv, m.name, m.nameEn, `${m.accentName} · ${m.keywords.join(' · ')}`);
    btn.dataset.chassis = id;
    btn.addEventListener('click', () => selectChassis(id));
    pickChassis.appendChild(btn);
  }

  for (const id of WEAPON_ORDER) {
    const spec = WEAPON_CATALOG[id];
    const accent = WEAPON_ACCENT_COLORS[id];
    const cv = document.createElement('canvas');
    cv.width = 180;
    cv.height = 100;
    cv.setAttribute('aria-hidden', 'true');
    paintWeapon(ctx2d(cv), id, { centerX: 58, centerY: 50, scale: 1.12, rotation: 0 });
    const btn = createPickCard(
      accent,
      cv,
      spec.name,
      `${spec.caliberMm} mm`,
      `伤害 ${spec.damage} · 穿深 ${spec.penetration} · 装填 ${spec.reloadTime}s`,
    );
    btn.dataset.weapon = id;
    btn.addEventListener('click', () => selectWeapon(id));
    pickWeapons.appendChild(btn);
  }

  // 副武器：空置 + 四种武器（实际可选性还会按底盘副炮位承载上限在 syncGarage 中禁用）
  const emptyCv = document.createElement('canvas');
  emptyCv.width = 180;
  emptyCv.height = 100;
  emptyCv.setAttribute('aria-hidden', 'true');
  const emptyCtx = ctx2d(emptyCv);
  emptyCtx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
  emptyCtx.setLineDash([6, 4]);
  emptyCtx.lineWidth = 2;
  emptyCtx.beginPath();
  emptyCtx.arc(90, 50, 25, 0, Math.PI * 2);
  emptyCtx.stroke();
  const emptyBtn = createPickCard('#94a3b8', emptyCv, '空置', 'EMPTY', '不安装副武器：主武器保持全部数值，也没有副武器火力');
  emptyBtn.dataset.secondaryWeapon = '';
  emptyBtn.addEventListener('click', () => selectSecondaryWeapon(null));
  pickSecondary.appendChild(emptyBtn);

  for (const id of WEAPON_ORDER) {
    const spec = WEAPON_CATALOG[id];
    const accent = WEAPON_ACCENT_COLORS[id];
    const cv = document.createElement('canvas');
    cv.width = 180;
    cv.height = 100;
    cv.setAttribute('aria-hidden', 'true');
    paintWeapon(ctx2d(cv), id, { centerX: 58, centerY: 50, scale: 1.12, rotation: 0 });
    const effRate = Math.round(
      (SECONDARY_WEAPON_RULES.fireRateScaleByWeapon?.[id] ?? SECONDARY_WEAPON_RULES.fireRateScale) * 100,
    );
    const btn = createPickCard(
      accent,
      cv,
      spec.name,
      `${spec.caliberMm} mm`,
      `单发 ${spec.damage} · 副武器射速 ${effRate}% · 穿深 ${spec.penetration}`,
    );
    btn.dataset.secondaryWeapon = id;
    btn.addEventListener('click', () => selectSecondaryWeapon(id));
    pickSecondary.appendChild(btn);
  }

  for (const kind of ['infrared', 'radar'] as const) {
    const model = DETECTOR_ART_MODELS[kind];
    const spec = kind === 'infrared' ? INFRARED_DETECTOR_SPEC : RADAR_DETECTOR_SPEC;
    const cv = document.createElement('canvas');
    cv.width = 140;
    cv.height = 140;
    cv.setAttribute('aria-hidden', 'true');
    // 探测器本体在 64 母版里只占约 15–18 单位：放大到约 100px 便于在卡片里看清
    paintDetector(ctx2d(cv), kind, {
      centerX: 70,
      centerY: 70,
      scale: kind === 'infrared' ? 6.6 : 5.8,
      rotation: 0,
      glow: 0.95,
    });
    const note =
      kind === 'infrared'
        ? `±${INFRARED_DETECTOR_SPEC.halfAngleDeg}° 扇扫 · ${INFRARED_DETECTOR_SPEC.range} 格 · 无 IFF`
        : `360° 圆波 · ${RADAR_DETECTOR_SPEC.range} 格 · 带 IFF`;
    const btn = createPickCard(model.accent, cv, model.name, `${spec.mass} t`, note);
    btn.dataset.detector = kind;
    btn.addEventListener('click', () => selectDetector(kind));
    pickDetectors.appendChild(btn);
  }
}

function syncGarage(): void {
  const slot = selectedSlot();
  for (const btn of pickChassis.querySelectorAll<HTMLButtonElement>('.mn-pick-card')) {
    const id = btn.dataset.chassis as ChassisId;
    const allowed = chassisAllowedInSlot(id, slot);
    btn.disabled = !allowed;
    btn.classList.toggle('is-locked', !allowed);
    btn.title = allowed
      ? ''
      : `${CHASSIS_MODELS[id].name}只能装入${klassLabelOfClass(chassisSlotClass(id))}车位，当前编辑的是${slot.label}`;
    const on = allowed && id === state.chassis;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const btn of pickWeapons.querySelectorAll<HTMLButtonElement>('.mn-pick-card')) {
    const on = btn.dataset.weapon === state.weapon;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const secondarySlot = hasSecondarySlot(state.chassis);
  for (const btn of pickSecondary.querySelectorAll<HTMLButtonElement>('.mn-pick-card')) {
    const raw = btn.dataset.secondaryWeapon ?? '';
    const weapon = raw === '' ? null : (raw as WeaponKind);
    const allowed = secondaryWeaponAllowed(state.chassis, weapon);
    btn.disabled = !secondarySlot || !allowed;
    btn.classList.toggle('is-locked', btn.disabled);
    btn.title = !secondarySlot
      ? '该底盘只有 1 个炮位，无法安装副武器'
      : !allowed && weapon
        ? `${WEAPON_CATALOG[weapon].name}超出副炮位小座圈承载上限`
        : '';
    const on = !btn.disabled && weapon === state.secondaryWeapon;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const btn of pickDetectors.querySelectorAll<HTMLButtonElement>('.mn-pick-card')) {
    const on = btn.dataset.detector === state.detector;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  syncLoadoutTexts();
  syncGarageSaveUI();
}

function selectChassis(id: ChassisId): void {
  const slot = selectedSlot();
  if (!chassisAllowedInSlot(id, slot)) {
    sfx('back');
    const allowed = chassisOptionsForClass(slot.klass)
      .map((cid) => CHASSIS_MODELS[cid].name)
      .join(' / ');
    toast(`${slot.label}只能装入 ${allowed}`, 'warn');
    return;
  }
  if (state.chassis === id) return;
  state.chassis = id;
  // 换到底盘后重新校验副武器：单炮位底盘自动空置，小座圈装不下的武器也回退为空置
  if (!hasSecondarySlot(id) || !secondaryWeaponAllowed(id, state.secondaryWeapon)) {
    state.secondaryWeapon = null;
  }
  commitCurrentSlot();
  syncGarage();
  sfx('select');
  toast(`已把 ${slot.label} 底盘改为 · ${CHASSIS_MODELS[id].name}`, 'ok');
}

function selectWeapon(id: WeaponKind): void {
  if (state.weapon === id) return;
  state.weapon = id;
  commitCurrentSlot();
  syncGarage();
  sfx('select');
  toast(`已选择武器 · ${WEAPON_CATALOG[id].name}`, 'ok');
}

function selectSecondaryWeapon(id: WeaponKind | null): void {
  if (state.secondaryWeapon === id) return;
  if (id !== null && !secondaryWeaponAllowed(state.chassis, id)) {
    sfx('back');
    toast(`${WEAPON_CATALOG[id].name}超出副炮位小座圈承载上限`, 'warn');
    return;
  }
  state.secondaryWeapon = id;
  commitCurrentSlot();
  syncGarage();
  sfx('select');
  toast(id ? `已选择副武器 · ${WEAPON_CATALOG[id].name}` : '已空置副武器', 'ok');
}

function selectDetector(kind: DetectorKind): void {
  if (state.detector === kind) return;
  state.detector = kind;
  commitCurrentSlot();
  syncGarage();
  sfx('select');
  toast(`已选择探测器 · ${DETECTOR_ART_MODELS[kind].name}`, 'ok');
}

/* ───────────────────────── 坦克库 · 车库编成（一次战斗上场 6 台：轻/装甲 3 · 中型 2 · 重型 1） ───────────────────────── */

type GarageSlotClass = 'light' | 'medium' | 'heavy';

interface GarageSlotSpec {
  id: string;
  klass: GarageSlotClass;
  /** 车位显示名（如「轻 / 装甲位 1」） */
  label: string;
  klassLabel: string;
}

/** 一个车库 = 一次战斗上场的 6 台坦克：3 个轻 / 装甲位（装甲车与轻型坦克共用）、2 个中型位、1 个重型位 */
const GARAGE_SLOTS: readonly GarageSlotSpec[] = [
  { id: 'light-1', klass: 'light', label: '轻 / 装甲位 1', klassLabel: '轻 / 装甲' },
  { id: 'light-2', klass: 'light', label: '轻 / 装甲位 2', klassLabel: '轻 / 装甲' },
  { id: 'light-3', klass: 'light', label: '轻 / 装甲位 3', klassLabel: '轻 / 装甲' },
  { id: 'medium-1', klass: 'medium', label: '中型位 1', klassLabel: '中型' },
  { id: 'medium-2', klass: 'medium', label: '中型位 2', klassLabel: '中型' },
  { id: 'heavy-1', klass: 'heavy', label: '重型位 1', klassLabel: '重型' },
];

const SLOT_CLASS_ACCENT: Readonly<Record<GarageSlotClass, string>> = {
  light: '#a3e635',
  medium: '#60a5fa',
  heavy: '#f97316',
};

interface GarageSlotConfig {
  chassis: ChassisId;
  weapon: WeaponKind;
  /** 副武器（仅中 / 重型坦克第 2 炮位有效；null = 空置） */
  secondaryWeapon: WeaponKind | null;
  detector: DetectorKind;
}

interface GaragePreset {
  id: string;
  name: string;
  slots: Record<string, GarageSlotConfig>;
  updatedAt: number;
}

const GARAGE_STORAGE_KEY = 'tank-menu-garages-v2';
const MAX_GARAGE_NAME = 16;
const MAX_GARAGE_PRESETS = 12;
const DEFAULT_GARAGE_NAME = '初始编队';


const gsaveBaysEl = $<HTMLDivElement>('mn-gsave-bays');
const gsaveHintEl = $<HTMLParagraphElement>('mn-gsave-hint');
const gsaveCurrentEl = $<HTMLSpanElement>('mn-gsave-current');
const gpresetsEl = $<HTMLDivElement>('mn-gpresets');
const garageNameInput = $<HTMLInputElement>('mn-garage-name');
const garageNewBtn = $<HTMLButtonElement>('mn-garage-new');
const garageResetBtn = $<HTMLButtonElement>('mn-garage-reset');
const garageDeleteBtn = $<HTMLButtonElement>('mn-garage-delete');

function slotOf(id: string): GarageSlotSpec {
  return GARAGE_SLOTS.find((s) => s.id === id) ?? GARAGE_SLOTS[3];
}

function chassisSlotClass(id: ChassisId): GarageSlotClass {
  if (id === 'heavy-tank') return 'heavy';
  if (id === 'medium-tank') return 'medium';
  return 'light';
}

function klassLabelOfClass(klass: GarageSlotClass): string {
  return klass === 'light' ? '轻 / 装甲' : klass === 'medium' ? '中型' : '重型';
}

function chassisAllowedInSlot(id: ChassisId, slot: GarageSlotSpec): boolean {
  return chassisSlotClass(id) === slot.klass;
}

function chassisOptionsForClass(klass: GarageSlotClass): ChassisId[] {
  return CHASSIS_ORDER.filter((id) => chassisSlotClass(id) === klass);
}

/** 默认 6 台编成：轻 / 装甲 3（装甲车 + 轻型坦克 ×2）· 中型 2 · 重型 1 */
function defaultSlotConfig(slotId: string): GarageSlotConfig {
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

function defaultSlotConfigs(): Record<string, GarageSlotConfig> {
  const slots: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) slots[slot.id] = defaultSlotConfig(slot.id);
  return slots;
}

function cloneSlots(slots: Record<string, GarageSlotConfig>): Record<string, GarageSlotConfig> {
  const out: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) out[slot.id] = { ...slots[slot.id] };
  return out;
}

function makeGarageId(): string {
  return `garage-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function makeDefaultPreset(): GaragePreset {
  return { id: makeGarageId(), name: DEFAULT_GARAGE_NAME, slots: defaultSlotConfigs(), updatedAt: Date.now() };
}

function sanitizeSlotConfig(raw: unknown, slotId: string): GarageSlotConfig {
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

function sanitizePreset(raw: unknown): GaragePreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id) return null;
  const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim().slice(0, MAX_GARAGE_NAME) : '未命名编队';
  const rawSlots = rec.slots && typeof rec.slots === 'object' ? (rec.slots as Record<string, unknown>) : {};
  const slots: Record<string, GarageSlotConfig> = {};
  for (const slot of GARAGE_SLOTS) slots[slot.id] = sanitizeSlotConfig(rawSlots[slot.id], slot.id);
  const updatedAt = typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now();
  return { id: rec.id, name, slots, updatedAt };
}

interface StoredGarages {
  activeId: string;
  presets: GaragePreset[];
}

function writeGarages(): void {
  try {
    const payload: StoredGarages = { activeId: activeGarageId, presets: garagePresets };
    window.localStorage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // 本地存储不可用时仅保留内存状态
  }
}

function loadGarages(): StoredGarages {
  try {
    const raw = window.localStorage.getItem(GARAGE_STORAGE_KEY);
    if (raw === null) {
      const seeded = makeDefaultPreset();
      const initial: StoredGarages = { activeId: seeded.id, presets: [seeded] };
      try {
        window.localStorage.setItem(GARAGE_STORAGE_KEY, JSON.stringify(initial));
      } catch {
        // 忽略：仅保留内存状态
      }
      return initial;
    }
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
    const seeded = makeDefaultPreset();
    return { activeId: seeded.id, presets: [seeded] };
  }
}

const loadedGarages = loadGarages();
const garagePresets: GaragePreset[] = loadedGarages.presets;
let activeGarageId: string = loadedGarages.activeId;
// 首次进入随机一个车位，之后恢复上次长期记忆的车位
let selectedSlotId: string = pickInitialGarageSlotId();

function activeGarage(): GaragePreset {
  return garagePresets.find((p) => p.id === activeGarageId) ?? garagePresets[0];
}

function selectedSlot(): GarageSlotSpec {
  return slotOf(selectedSlotId);
}

/** 把选中车位的配置载入「当前坦克配置」（state.chassis/weapon/detector），供预览、主菜单与匹配 / 人机出战使用 */
function applySelectedSlotToState(): void {
  const cfg = activeGarage().slots[selectedSlotId] ?? defaultSlotConfig(selectedSlotId);
  state.chassis = cfg.chassis;
  state.weapon = cfg.weapon;
  state.secondaryWeapon = secondaryWeaponAllowed(cfg.chassis, cfg.secondaryWeapon) ? cfg.secondaryWeapon : null;
  state.detector = cfg.detector;
}

/** 把「当前坦克配置」写回当前车库的选中车位并落盘 */
function commitCurrentSlot(): void {
  const garage = activeGarage();
  const slot = selectedSlot();
  garage.slots[slot.id] = {
    chassis: state.chassis,
    weapon: state.weapon,
    secondaryWeapon: state.secondaryWeapon,
    detector: state.detector,
  };
  garage.updatedAt = Date.now();
  writeGarages();
}

function formatStamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function garageSummaryText(garage: GaragePreset): string {
  const counts = new Map<string, number>();
  for (const slot of GARAGE_SLOTS) {
    const name = CHASSIS_MODELS[garage.slots[slot.id].chassis].name;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, n]) => (n > 1 ? `${name}×${n}` : name)).join(' · ');
}

function renderGaragePresets(): void {
  gpresetsEl.replaceChildren();
  for (const garage of garagePresets) {
    const active = garage.id === activeGarageId;
    const card = document.createElement('article');
    card.className = `mn-gpreset${active ? ' is-active' : ''}`;
    card.dataset.garageId = garage.id;

    const head = document.createElement('header');
    head.className = 'mn-gpreset-head';
    const name = document.createElement('strong');
    name.className = 'mn-gpreset-name';
    name.textContent = garage.name;
    const tag = document.createElement('span');
    tag.className = 'mn-gpreset-tag';
    tag.textContent = active ? '出战中' : '已保存';
    head.append(name, tag);

    const summary = document.createElement('p');
    summary.className = 'mn-gpreset-summary';
    summary.textContent = garageSummaryText(garage);

    const foot = document.createElement('div');
    foot.className = 'mn-gpreset-foot';
    const time = document.createElement('small');
    time.className = 'mn-gpreset-time';
    time.textContent = `6 台 · 更新于 ${formatStamp(garage.updatedAt)}`;
    foot.appendChild(time);
    if (!active) {
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'mn-btn ghost sm';
      useBtn.dataset.presetAction = 'activate';
      useBtn.dataset.garageId = garage.id;
      useBtn.textContent = '设为出战';
      foot.appendChild(useBtn);
    }
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mn-btn ghost sm mn-danger-ghost';
    delBtn.dataset.presetAction = 'delete';
    delBtn.dataset.garageId = garage.id;
    delBtn.textContent = '删除';
    delBtn.disabled = garagePresets.length <= 1;
    if (delBtn.disabled) delBtn.title = '至少保留一套车库方案';
    foot.appendChild(delBtn);

    card.append(head, summary, foot);
    gpresetsEl.appendChild(card);
  }
}

function renderGarageSlots(): void {
  gsaveBaysEl.replaceChildren();
  const garage = activeGarage();
  for (const slot of GARAGE_SLOTS) {
    const cfg = garage.slots[slot.id];
    const accent = SLOT_CLASS_ACCENT[slot.klass];
    const selected = slot.id === selectedSlotId;
    const card = document.createElement('article');
    card.className = `mn-bay is-occupied${selected ? ' is-selected' : ''}`;
    card.dataset.slot = slot.id;
    card.style.setProperty('--accent', accent);
    card.style.setProperty('--accent-soft', hexA(accent, 0.14));
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-pressed', selected ? 'true' : 'false');
    card.title = selected ? '正在编辑该车位' : `点击编辑 ${slot.label}`;

    const head = document.createElement('header');
    head.className = 'mn-bay-head';
    const classEl = document.createElement('span');
    classEl.className = 'mn-bay-class';
    classEl.textContent = slot.label;
    const tag = document.createElement('span');
    tag.className = 'mn-bay-tag';
    tag.textContent = selected ? '编辑中' : '点击编辑';
    head.append(classEl, tag);

    const body = document.createElement('div');
    body.className = 'mn-bay-body';
    const cv = document.createElement('canvas');
    cv.width = 180;
    cv.height = 112;
    cv.setAttribute('aria-hidden', 'true');
    drawMiniTank(cv, cfg.chassis, cfg.weapon, cfg.secondaryWeapon, cfg.detector, -0.14);
    const info = document.createElement('div');
    info.className = 'mn-bay-info';
    const name = document.createElement('strong');
    name.className = 'mn-bay-name';
    name.textContent = CHASSIS_MODELS[cfg.chassis].name;
    const loadout = document.createElement('span');
    loadout.className = 'mn-bay-loadout';
    const secondaryText = cfg.secondaryWeapon ? ` + ${WEAPON_CATALOG[cfg.secondaryWeapon].name}` : '';
    loadout.textContent = `${WEAPON_CATALOG[cfg.weapon].name}${secondaryText} · ${DETECTOR_ART_MODELS[cfg.detector].name}`;
    const sub = document.createElement('small');
    sub.className = 'mn-bay-time';
    sub.textContent = `${WEAPON_CATALOG[cfg.weapon].caliberMm} mm · ${CHASSIS_MODELS[cfg.chassis].nameEn}`;
    info.append(name, loadout, sub);
    body.append(cv, info);

    card.append(head, body);
    card.addEventListener('click', () => selectGarageSlot(slot.id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectGarageSlot(slot.id);
      }
    });
    card.addEventListener('pointerenter', hoverSfx);
    gsaveBaysEl.appendChild(card);
  }
}

function updateGarageHint(): void {
  const garage = activeGarage();
  const slot = selectedSlot();
  const options = chassisOptionsForClass(slot.klass)
    .map((id) => CHASSIS_MODELS[id].name)
    .join(' / ');
  const c = CHASSIS_MODELS[state.chassis];
  const w = WEAPON_CATALOG[state.weapon];
  const secondary = state.secondaryWeapon ? WEAPON_CATALOG[state.secondaryWeapon] : null;
  const d = DETECTOR_ART_MODELS[state.detector];
  gsaveCurrentEl.textContent = `当前编辑：${slot.label} · ${c.name} · ${w.name}${secondary ? ` + ${secondary.name}` : ''} · ${d.name}`;
  gsaveHintEl.dataset.tone = 'info';
  gsaveHintEl.textContent = `正在编辑 ${slot.label}（可选底盘：${options}）· 已保存 ${garagePresets.length} 套车库方案，当前出战：${garage.name}`;
  garageDeleteBtn.disabled = garagePresets.length <= 1;
}

function syncGarageSaveUI(): void {
  updateGarageHint();
  if (document.activeElement !== garageNameInput) garageNameInput.value = activeGarage().name;
  renderGaragePresets();
  renderGarageSlots();
}

function selectGarageSlot(slotId: string): void {
  if (selectedSlotId === slotId) return;
  selectedSlotId = slotId;
  rememberGarageSlotId(slotId);
  applySelectedSlotToState();
  syncGarage();
  sfx('select');
  toast(`正在编辑 · ${slotOf(slotId).label}`, 'info');
}

function activateGarage(id: string): void {
  if (id === activeGarageId) return;
  const target = garagePresets.find((p) => p.id === id);
  if (!target) return;
  activeGarageId = id;
  writeGarages();
  applySelectedSlotToState();
  syncGarage();
  sfx('select');
  toast(`已切换到车库方案 · ${target.name}（出战）`, 'ok');
}

function createGarageCopy(): void {
  if (garagePresets.length >= MAX_GARAGE_PRESETS) {
    sfx('back');
    toast(`最多保存 ${MAX_GARAGE_PRESETS} 套车库方案，请先删除不需要的方案`, 'warn');
    return;
  }
  const source = activeGarage();
  let n = garagePresets.length + 1;
  let name = `方案 ${n}`;
  while (garagePresets.some((p) => p.name === name)) {
    n += 1;
    name = `方案 ${n}`;
  }
  const copy: GaragePreset = { id: makeGarageId(), name, slots: cloneSlots(source.slots), updatedAt: Date.now() };
  garagePresets.push(copy);
  activeGarageId = copy.id;
  writeGarages();
  syncGarage();
  sfx('key-bound');
  toast(`已另存为新方案 · ${name}（当前出战）`, 'ok');
}

function deleteGarage(id: string): void {
  if (garagePresets.length <= 1) {
    sfx('back');
    toast('至少保留一套车库方案', 'warn');
    return;
  }
  const idx = garagePresets.findIndex((p) => p.id === id);
  if (idx < 0) return;
  const [removed] = garagePresets.splice(idx, 1);
  if (activeGarageId === id) {
    activeGarageId = garagePresets[0].id;
    applySelectedSlotToState();
  }
  writeGarages();
  syncGarage();
  sfx('back');
  toast(`已删除车库方案 · ${removed.name}`, 'warn');
}

function resetActiveGarageLineup(): void {
  const garage = activeGarage();
  garage.slots = defaultSlotConfigs();
  garage.updatedAt = Date.now();
  writeGarages();
  applySelectedSlotToState();
  syncGarage();
  sfx('reset');
  toast(`已恢复默认编成 · 3 轻/装甲 · 2 中 · 1 重（${garage.name}）`, 'ok');
}

garageNameInput.addEventListener('input', () => {
  const garage = activeGarage();
  const value = garageNameInput.value.trim().slice(0, MAX_GARAGE_NAME);
  garage.name = value || '未命名编队';
  garage.updatedAt = Date.now();
  writeGarages();
  updateGarageHint();
  renderGaragePresets();
});

garageNameInput.addEventListener('blur', () => {
  garageNameInput.value = activeGarage().name;
});

garageNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    garageNameInput.blur();
  }
});

garageNewBtn.addEventListener('click', createGarageCopy);
garageResetBtn.addEventListener('click', resetActiveGarageLineup);
garageDeleteBtn.addEventListener('click', () => deleteGarage(activeGarageId));

gpresetsEl.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-preset-action]');
  if (!btn) return;
  const id = btn.dataset.garageId;
  if (!id) return;
  if (btn.dataset.presetAction === 'activate') activateGarage(id);
  else if (btn.dataset.presetAction === 'delete') deleteGarage(id);
});

/* ───────────────────────── 设置 ───────────────────────── */

const volMaster = $<HTMLInputElement>('mn-vol-master');
const volMasterOut = $<HTMLOutputElement>('mn-vol-master-out');
const volSfx = $<HTMLInputElement>('mn-vol-sfx');
const volSfxOut = $<HTMLOutputElement>('mn-vol-sfx-out');
const volMusic = $<HTMLInputElement>('mn-vol-music');
const volMusicOut = $<HTMLOutputElement>('mn-vol-music-out');
const mutedCheck = $<HTMLInputElement>('mn-muted');
const qualitySeg = $<HTMLDivElement>('mn-quality');
const fpsSeg = $<HTMLDivElement>('mn-fps');
const markersCheck = $<HTMLInputElement>('mn-markers');
const cameraCheck = $<HTMLInputElement>('mn-camera');
const autoAimCheck = $<HTMLInputElement>('mn-autoaim');
const mobileModeSeg = $<HTMLDivElement>('mn-mobile-mode');
const sensitivityControls = [
  {
    key: 'cameraFollow',
    input: $<HTMLInputElement>('mn-sens-camera'),
    output: $<HTMLOutputElement>('mn-sens-camera-out'),
  },
  {
    key: 'turretTurn',
    input: $<HTMLInputElement>('mn-sens-turret'),
    output: $<HTMLOutputElement>('mn-sens-turret-out'),
  },
  {
    key: 'joystickMove',
    input: $<HTMLInputElement>('mn-sens-move'),
    output: $<HTMLOutputElement>('mn-sens-move-out'),
  },
  {
    key: 'joystickTurn',
    input: $<HTMLInputElement>('mn-sens-turn'),
    output: $<HTMLOutputElement>('mn-sens-turn-out'),
  },
  {
    key: 'joystickDeadzone',
    input: $<HTMLInputElement>('mn-sens-deadzone'),
    output: $<HTMLOutputElement>('mn-sens-deadzone-out'),
  },
  {
    key: 'zoomSpeed',
    input: $<HTMLInputElement>('mn-sens-zoom'),
    output: $<HTMLOutputElement>('mn-sens-zoom-out'),
  },
] as const satisfies ReadonlyArray<{
  key: keyof ControlSensitivity;
  input: HTMLInputElement;
  output: HTMLOutputElement;
}>;
const hullModesEl = $<HTMLDivElement>('mn-hull-modes');
const turretModesEl = $<HTMLDivElement>('mn-turret-modes');
const schemeSummaryEl = $<HTMLParagraphElement>('mn-scheme-summary');
const keysEl = $<HTMLDivElement>('mn-keys');
const bindMsgEl = $<HTMLParagraphElement>('mn-bind-msg');
const bindUndoBtn = $<HTMLButtonElement>('mn-bind-undo');
const bindResetBtn = $<HTMLButtonElement>('mn-bind-reset');
const resetSettingsBtn = $<HTMLButtonElement>('mn-reset-settings');
const nicknameInput = $<HTMLInputElement>('mn-nickname-input');
const nicknameCountEl = $<HTMLElement>('mn-nickname-count');
const nicknameSaveBtn = $<HTMLButtonElement>('mn-nickname-save');
const nicknameMsgEl = $<HTMLElement>('mn-nickname-msg');
const nicknameCardEl = document.querySelector<HTMLElement>('.mn-nickname-card');
const nicknamePreviewCanvas = $<HTMLCanvasElement>('mn-nickname-preview');
const nicknamePreviewCtx = ctx2d(nicknamePreviewCanvas);
let nicknamePreviewFlashAt = 0;

/* ── 昵称 ── */

function updateNicknameCount(): void {
  const length = Array.from(nicknameInput.value.trim()).length;
  nicknameCountEl.textContent = `${length}/${NICKNAME_RULES.max}`;
}

function setNicknameMessage(text: string, tone: 'info' | 'ok' | 'warn'): void {
  nicknameMsgEl.textContent = text;
  nicknameMsgEl.dataset.tone = tone;
}

/** 设置页实时绘制战术呼号铭牌预览：跟随输入、呼吸辉光与周期扫描光 */
function drawNicknamePreview(now: number): void {
  const canvas = nicknamePreviewCanvas;
  const ctx = nicknamePreviewCtx;
  const w = canvas.width;
  const h = canvas.height;
  const time = now / 1000;
  const draft = normalizeNickname(nicknameInput.value) || playerNickname;

  ctx.clearRect(0, 0, w, h);
  const backdrop = ctx.createLinearGradient(0, 0, 0, h);
  backdrop.addColorStop(0, '#081322');
  backdrop.addColorStop(1, '#040911');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.06)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= w; gx += 32) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = 0; gy <= h; gy += 24) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }
  ctx.restore();

  const scanY = ((time * 26) % (h + 60)) - 30;
  const scan = ctx.createLinearGradient(0, scanY - 18, 0, scanY + 18);
  scan.addColorStop(0, 'rgba(56, 189, 248, 0)');
  scan.addColorStop(0.5, 'rgba(56, 189, 248, 0.06)');
  scan.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = scan;
  ctx.fillRect(0, scanY - 18, w, 36);

  const flash =
    nicknamePreviewFlashAt > 0
      ? Math.max(0, 1 - (now - nicknamePreviewFlashAt) / (NICKNAME_ART_MODEL.flashLife * 1000))
      : 0;
  paintNicknamePlate(ctx, {
    x: 34,
    y: 42,
    width: w - 68,
    height: 92,
    nickname: draft,
    side: 'player',
    align: 'left',
    time,
    seed: 0.6,
    tag: 'TACTICAL CALLSIGN // PILOT ID',
    meta: 'LINK // READY',
    flash,
  });

  ctx.font = '9px "Cascadia Code", Consolas, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(148, 163, 184, 0.56)';
  ctx.textAlign = 'left';
  ctx.fillText('PERSONNEL FILE · TANK ARENA', 34, h - 16);
  ctx.textAlign = 'right';
  ctx.fillText('CALLSIGN PLATE v1.1', w - 34, h - 16);
}

function syncNicknameSettings(): void {
  // 正在编辑昵称时不要用已保存值覆盖输入框（例如同时切换画质 / 帧率会触发 syncSettingsUI）
  if (document.activeElement !== nicknameInput) {
    nicknameInput.value = playerNickname;
    nicknameInput.classList.remove('is-invalid');
    updateNicknameCount();
    setNicknameMessage('昵称会显示在主界面与对局 HUD，并在联机对战中同步给对手。', 'info');
  }
}

function saveNickname(): void {
  const error = validateNickname(nicknameInput.value);
  if (error) {
    nicknameInput.classList.add('is-invalid');
    setNicknameMessage(error, 'warn');
    sfx('toggle-off');
    nicknameInput.focus();
    return;
  }
  const account = accountStore.getCurrentAccount();
  const result = nicknameStore.setNickname(nicknameInput.value, account?.uid ?? '');
  if (!result.ok) {
    nicknameInput.classList.add('is-invalid');
    setNicknameMessage(result.error, 'warn');
    sfx('toggle-off');
    return;
  }
  playerNickname = result.nickname;
  nicknameInput.value = playerNickname;
  nicknameInput.classList.remove('is-invalid');
  updateNicknameCount();
  setNicknameMessage(`昵称已保存：${playerNickname}`, 'ok');
  nicknamePreviewFlashAt = performance.now();
  if (nicknameCardEl) {
    nicknameCardEl.classList.remove('is-saved');
    void nicknameCardEl.offsetWidth;
    nicknameCardEl.classList.add('is-saved');
    window.setTimeout(() => nicknameCardEl.classList.remove('is-saved'), 900);
  }
  applyAccountToTopbar();
  syncNicknameDisplays();
  sfx('key-bound');
  toast(`昵称已更新 · ${playerNickname}`, 'ok');
}

/* ── 控制方案（底盘控制 1/2 · 炮台控制 1/2 · 鼠标开火键） ── */

function setBindMessage(text: string, tone: 'info' | 'ok' | 'warn'): void {
  state.bindMessage = { text, tone };
}

function schemeKeysFor(kind: SchemeKeysKind): string[] {
  const b = state.bindings;
  switch (kind) {
    case 'hull-wasd':
      return WASD_ACTIONS.map((id) => formatKeyCode(b[id]));
    case 'hull-tracks':
      return TRACK_ACTIONS.map((id) => formatKeyCode(b[id]));
    case 'turret-mouse':
      return [formatMouseButton(state.mouseFireButton)];
    case 'turret-keys':
      return [formatKeyCode(b.turretLeft), formatKeyCode(b.turretRight), formatKeyCode(b.fire)];
  }
}

function createSchemeCard(
  kicker: string,
  title: string,
  desc: string,
  keysKind: SchemeKeysKind,
  datasetKey: 'hullMode' | 'turretMode',
  value: string,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mn-scheme-card';
  btn.dataset[datasetKey] = value;
  btn.dataset.keysKind = keysKind;
  const kickerEl = document.createElement('em');
  kickerEl.className = 'mn-scheme-kicker';
  kickerEl.textContent = kicker;
  const titleEl = document.createElement('strong');
  titleEl.textContent = title;
  const keysSpan = document.createElement('span');
  keysSpan.className = 'mn-scheme-keys';
  const descEl = document.createElement('small');
  descEl.textContent = desc;
  btn.append(kickerEl, titleEl, keysSpan, descEl);
  return btn;
}

function buildControlScheme(): void {
  hullModesEl.replaceChildren();
  for (const opt of HULL_MODE_OPTIONS) {
    const btn = createSchemeCard(opt.kicker, opt.title, opt.desc, opt.keysKind, 'hullMode', opt.id);
    btn.addEventListener('click', () => selectHullMode(opt.id));
    hullModesEl.appendChild(btn);
  }
  turretModesEl.replaceChildren();
  for (const opt of TURRET_MODE_OPTIONS) {
    const btn = createSchemeCard(opt.kicker, opt.title, opt.desc, opt.keysKind, 'turretMode', opt.id);
    btn.addEventListener('click', () => selectTurretMode(opt.id));
    turretModesEl.appendChild(btn);
  }
}

function syncSchemeUI(): void {
  for (const btn of hullModesEl.querySelectorAll<HTMLButtonElement>('.mn-scheme-card')) {
    const on = btn.dataset.hullMode === state.hullMode;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const btn of turretModesEl.querySelectorAll<HTMLButtonElement>('.mn-scheme-card')) {
    const on = btn.dataset.turretMode === state.turretMode;
    btn.classList.toggle('selected', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  // 方案卡上的键位提示随绑定实时刷新
  for (const btn of document.querySelectorAll<HTMLButtonElement>('.mn-scheme-card[data-keys-kind]')) {
    const kind = btn.dataset.keysKind as SchemeKeysKind;
    const wrap = btn.querySelector('.mn-scheme-keys');
    if (!wrap) continue;
    wrap.replaceChildren();
    for (const label of schemeKeysFor(kind)) {
      const k = document.createElement('kbd');
      k.textContent = label;
      wrap.appendChild(k);
    }
  }
  const hull = state.hullMode === 'wasd' ? '底盘控制 1（WSAD 转向驾驶）' : '底盘控制 2（WESD 履带分开）';
  const turret =
    state.turretMode === 'mouse'
      ? `炮台控制 1（鼠标瞄准 · ${formatMouseButton(state.mouseFireButton)}开火）`
      : `炮台控制 2（双键转动 · ${formatKeyCode(state.bindings.fire)}开火）`;
  const detector = formatKeyCode(state.bindings.detector);
  const detectorVision = formatKeyCode(state.bindings.detectorVision);
  schemeSummaryEl.textContent = `当前方案：${hull} + ${turret} · 探测器 ${detector} 按住探测 · ${detectorVision} 探测视野。`;
}

function selectHullMode(mode: HullControlMode): void {
  if (state.hullMode === mode) return;
  state.hullMode = mode;
  state.capturingAction = null;
  state.capturingMouseFire = false;
  persistControlSettings();
  renderControlUI();
  sfx('toggle-on');
  const opt = HULL_MODE_OPTIONS.find((o) => o.id === mode);
  toast(`底盘控制方式 · ${opt ? `${opt.kicker} ${opt.title}` : mode}`, 'info');
}

function selectTurretMode(mode: TurretControlMode): void {
  if (state.turretMode === mode) return;
  state.turretMode = mode;
  state.capturingAction = null;
  state.capturingMouseFire = false;
  persistControlSettings();
  renderControlUI();
  sfx('toggle-on');
  const opt = TURRET_MODE_OPTIONS.find((o) => o.id === mode);
  toast(`炮台控制方式 · ${opt ? `${opt.kicker} ${opt.title}` : mode}`, 'info');
}

/* ── 按键绑定（按操作方案分组：使用中 / 未启用 / 待命） ── */

interface BindGroup {
  key: string;
  title: string;
  subtitle: string;
  active: boolean;
  idleBadge: string;
  actions: readonly ActionId[];
  includeMouseFire?: boolean;
}

function bindingGroups(): BindGroup[] {
  const hm = state.hullMode;
  const tm = state.turretMode;
  return [
    {
      key: 'wasd',
      title: '底盘控制 1 · WSAD',
      subtitle: 'W 前进 / S 后退 / A 左转 / D 右转 · 方向键同样有效',
      active: hm === 'wasd',
      idleBadge: '未启用',
      actions: WASD_ACTIONS,
    },
    {
      key: 'tracks',
      title: '底盘控制 2 · WESD 履带分开',
      subtitle: 'W 左前 / S 左后 · E 右前 / D 右后',
      active: hm === 'tracks',
      idleBadge: '未启用',
      actions: TRACK_ACTIONS,
    },
    {
      key: 'turret-wasd',
      title: '炮台控制 2 · QE 双键',
      subtitle: '配合底盘 1（WSAD）：Q 左转 / E 右转',
      active: tm === 'keys' && hm === 'wasd',
      idleBadge: '待命',
      actions: TURRET_WASD_ACTIONS,
    },
    {
      key: 'turret-tracks',
      title: '炮台控制 2 · QA 双键',
      subtitle: '配合底盘 2（WESD）：Q 左转 / A 右转',
      active: tm === 'keys' && hm === 'tracks',
      idleBadge: '待命',
      actions: TURRET_TRACK_ACTIONS,
    },
    {
      key: 'fire',
      title: '开火 / 探测 / 探测视野',
      subtitle: `炮台控制 1 用${formatMouseButton(state.mouseFireButton)} · 炮台控制 2 用 ${formatKeyCode(state.bindings.fire)}`,
      active: true,
      idleBadge: '',
      actions: ['fire', 'detector', 'detectorVision'],
      includeMouseFire: true,
    },
  ];
}

function bindNote(groupKey: string, id: ActionId): string {
  if (groupKey === 'tracks') return ACTION_SHORT_LABELS[id];
  if (id === 'fire') return state.turretMode === 'keys' ? '炮台控制 2 当前生效' : '炮台控制 2 待命';
  if (id === 'detector') return '所有组合生效 · 按住探测';
  if (id === 'detectorVision') return '所有组合生效 · 切换探测视野';
  if (groupKey === 'turret-wasd') {
    return state.turretMode === 'keys' && state.hullMode === 'wasd' ? '当前生效' : '切换至对应组合后生效';
  }
  if (groupKey === 'turret-tracks') {
    return state.turretMode === 'keys' && state.hullMode === 'tracks' ? '当前生效' : '切换至对应组合后生效';
  }
  return '';
}

function createBindRow(id: ActionId, groupKey: string): HTMLElement {
  const code = state.bindings[id];
  const capturing = state.capturingAction === id;
  const row = document.createElement('div');
  row.className = `mn-bind-row${capturing ? ' capturing' : ''}`;

  const label = document.createElement('div');
  label.className = 'mn-bind-label';
  const name = document.createElement('span');
  name.textContent = ACTION_LABELS[id];
  label.appendChild(name);
  const note = bindNote(groupKey, id);
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    label.appendChild(small);
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `mn-key-btn${capturing ? ' capturing' : ''}${!code && !capturing ? ' unbound' : ''}`;
  btn.dataset.bindAction = id;
  btn.title = `当前 code：${code || '未绑定'}（点击修改）`;
  const cap = document.createElement('span');
  cap.className = 'mn-key-cap';
  cap.textContent = capturing ? '请按下新键…' : formatKeyCode(code);
  const codeEl = document.createElement('span');
  codeEl.className = 'mn-key-code';
  codeEl.textContent = capturing ? 'Esc 取消' : code || '未绑定';
  btn.append(cap, codeEl);

  row.append(label, btn);
  return row;
}

function createMouseFireRow(): HTMLElement {
  const capturing = state.capturingMouseFire;
  const row = document.createElement('div');
  row.className = `mn-bind-row${capturing ? ' capturing' : ''}`;
  const label = document.createElement('div');
  label.className = 'mn-bind-label';
  const name = document.createElement('span');
  name.textContent = '鼠标开火键';
  label.appendChild(name);
  const small = document.createElement('small');
  small.textContent = state.turretMode === 'mouse' ? '炮台控制 1 当前生效' : '炮台控制 1 待命';
  label.appendChild(small);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `mn-key-btn${capturing ? ' capturing' : ''}`;
  btn.dataset.bindMouseFire = '1';
  btn.title = `当前 Mouse${state.mouseFireButton}（点击后按下鼠标左/中/右键修改）`;
  const cap = document.createElement('span');
  cap.className = 'mn-key-cap';
  cap.textContent = capturing ? '请按鼠标键…' : formatMouseButton(state.mouseFireButton);
  const codeEl = document.createElement('span');
  codeEl.className = 'mn-key-code';
  codeEl.textContent = capturing ? 'Esc 取消' : `Mouse${state.mouseFireButton}`;
  btn.append(cap, codeEl);

  row.append(label, btn);
  return row;
}

function renderControlUI(): void {
  keysEl.replaceChildren();
  for (const group of bindingGroups()) {
    const groupEl = document.createElement('div');
    groupEl.className = `mn-bind-group ${group.active ? 'active-group' : 'idle-group'}`;

    const head = document.createElement('div');
    head.className = 'mn-bind-group-head';
    const headText = document.createElement('div');
    const title = document.createElement('strong');
    title.append(group.title);
    const badge = document.createElement('span');
    badge.className = `mn-bind-badge ${group.active ? 'on' : 'off'}`;
    badge.textContent = group.active ? '使用中' : group.idleBadge;
    title.appendChild(badge);
    const sub = document.createElement('small');
    sub.textContent = group.subtitle;
    headText.append(title, sub);
    head.appendChild(headText);
    groupEl.appendChild(head);

    const rows = document.createElement('div');
    rows.className = 'mn-bind-rows';
    for (const id of group.actions) rows.appendChild(createBindRow(id, group.key));
    if (group.includeMouseFire) rows.appendChild(createMouseFireRow());
    groupEl.appendChild(rows);
    keysEl.appendChild(groupEl);
  }
  bindMsgEl.textContent = state.bindMessage.text;
  bindMsgEl.dataset.tone = state.bindMessage.tone;
  bindUndoBtn.disabled = state.prevSnapshot === null;
  syncSchemeUI();
}

function applyRebind(action: ActionId, code: string): void {
  const result = rebindKey(state.bindings, action, code);
  state.capturingAction = null;
  if (!result.changed) {
    sfx('back');
    setBindMessage(result.message, 'info');
    renderControlUI();
    return;
  }
  const snapshot: BindSnapshot = { bindings: { ...state.bindings }, mouseFireButton: state.mouseFireButton };
  state.bindings = result.bindings;
  state.prevSnapshot = snapshot;
  persistControlSettings();
  sfx('key-bound');
  setBindMessage(result.message, result.cleared.length > 0 ? 'warn' : 'ok');
  renderControlUI();
}

function undoBind(): void {
  const snap = state.prevSnapshot;
  if (!snap) return;
  state.bindings = { ...snap.bindings };
  state.mouseFireButton = snap.mouseFireButton;
  state.prevSnapshot = null;
  state.capturingAction = null;
  state.capturingMouseFire = false;
  persistControlSettings();
  sfx('back');
  setBindMessage('已撤销上一次改键', 'info');
  renderControlUI();
  toast('已撤销上一次改键', 'info');
}

function resetBindings(): void {
  state.prevSnapshot = { bindings: { ...state.bindings }, mouseFireButton: state.mouseFireButton };
  state.bindings = createDefaultKeyBindings();
  state.mouseFireButton = 0;
  state.capturingAction = null;
  state.capturingMouseFire = false;
  persistControlSettings();
  setBindMessage('已恢复默认按键（可点「撤销」还原）', 'ok');
  renderControlUI();
  toast('已恢复默认按键', 'ok');
}

function syncSettingsUI(): void {
  volMaster.value = String(state.volumes.master);
  volMasterOut.textContent = `${state.volumes.master}%`;
  volSfx.value = String(state.volumes.sfx);
  volSfxOut.textContent = `${state.volumes.sfx}%`;
  volMusic.value = String(state.volumes.music);
  volMusicOut.textContent = `${state.volumes.music}%`;
  mutedCheck.checked = state.muted;
  markersCheck.checked = state.showMarkers;
  cameraCheck.checked = state.cameraFollow;
  autoAimCheck.checked = state.autoAim;
  for (const btn of mobileModeSeg.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.mobile === state.mobileMode);
  }
  for (const control of sensitivityControls) {
    const percent = Math.round(state.sensitivity[control.key] * 100);
    control.input.value = String(percent);
    control.output.textContent = `${percent}%`;
  }
  for (const btn of qualitySeg.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.q === state.quality);
  }
  for (const btn of fpsSeg.querySelectorAll<HTMLButtonElement>('button')) {
    btn.classList.toggle('active', btn.dataset.fps === state.fpsLimit);
  }
  syncNicknameSettings();
  renderControlUI();
  syncAudioVolumes();
}

/** 把菜单里选择的操控方案 / 改键写入独立的玩家操作存档，战斗页读取同一份 */
function persistControlSettings(): void {
  savePlayerControls({
    version: 1,
    hullMode: state.hullMode,
    turretMode: state.turretMode,
    bindings: state.bindings,
    mouseFireButton: state.mouseFireButton,
    autoAim: state.autoAim,
    mobileMode: state.mobileMode,
    sensitivity: state.sensitivity,
  });
}

function resetSettings(): void {
  state.volumes = { ...DEFAULT_VOLUMES };
  state.muted = false;
  state.quality = 'high';
  state.fpsLimit = 'off';
  state.showMarkers = true;
  state.cameraFollow = true;
  state.autoAim = false;
  state.mobileMode = 'auto';
  state.sensitivity = { ...DEFAULT_CONTROL_SENSITIVITY };
  state.hullMode = 'wasd';
  state.turretMode = 'mouse';
  state.bindings = createDefaultKeyBindings();
  state.mouseFireButton = 0;
  state.capturingAction = null;
  state.capturingMouseFire = false;
  state.prevSnapshot = null;
  setBindMessage(BIND_DEFAULT_MESSAGE, 'info');
  persistControlSettings();
  syncSettingsUI();
  updateSoundButton();
  sfx('reset');
  toast('已恢复默认设置', 'ok');
}

function bindSettings(): void {
  volMaster.addEventListener('input', () => {
    state.volumes.master = Number(volMaster.value);
    volMasterOut.textContent = `${state.volumes.master}%`;
    syncAudioVolumes();
    sliderTickSfx();
  });
  volSfx.addEventListener('input', () => {
    state.volumes.sfx = Number(volSfx.value);
    volSfxOut.textContent = `${state.volumes.sfx}%`;
    syncAudioVolumes();
    sliderTickSfx();
  });
  volMusic.addEventListener('input', () => {
    state.volumes.music = Number(volMusic.value);
    volMusicOut.textContent = `${state.volumes.music}%`;
    syncAudioVolumes();
    sliderTickSfx();
  });
  mutedCheck.addEventListener('change', () => {
    state.muted = mutedCheck.checked;
    syncAudioVolumes();
    sfx(state.muted ? 'toggle-off' : 'toggle-on');
    updateSoundButton();
    toast(state.muted ? '已开启静音' : '已取消静音', 'info');
  });
  qualitySeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-q]');
    const q = btn?.dataset.q;
    if (q !== 'low' && q !== 'medium' && q !== 'high' && q !== 'ultra') return;
    if (state.quality === q) return;
    state.quality = q;
    syncSettingsUI();
    sfx('toggle-on');
    toast(`画质 · ${QUALITY_LABELS[q]}`, 'info');
  });
  fpsSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-fps]');
    const fps = btn?.dataset.fps;
    if (fps !== '60' && fps !== '120' && fps !== 'off') return;
    if (state.fpsLimit === fps) return;
    state.fpsLimit = fps;
    syncSettingsUI();
    sfx('toggle-on');
    toast(`帧率上限 · ${FPS_LABELS[fps]}`, 'info');
  });
  markersCheck.addEventListener('change', () => {
    state.showMarkers = markersCheck.checked;
    sfx(state.showMarkers ? 'toggle-on' : 'toggle-off');
    toast(state.showMarkers ? '已开启辅助标记' : '已关闭辅助标记', 'info');
  });
  cameraCheck.addEventListener('change', () => {
    state.cameraFollow = cameraCheck.checked;
    sfx(state.cameraFollow ? 'toggle-on' : 'toggle-off');
    toast(state.cameraFollow ? '已开启镜头自动回正' : '已关闭镜头自动回正', 'info');
  });
  autoAimCheck.addEventListener('change', () => {
    state.autoAim = autoAimCheck.checked;
    persistControlSettings();
    sfx(state.autoAim ? 'toggle-on' : 'toggle-off');
    toast(state.autoAim ? '已开启自动瞄准' : '已关闭自动瞄准', 'info');
  });
  mobileModeSeg.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-mobile]');
    const mode = btn?.dataset.mobile;
    if (mode !== 'auto' && mode !== 'touch' && mode !== 'desktop') return;
    if (state.mobileMode === mode) return;
    state.mobileMode = mode;
    persistControlSettings();
    syncSettingsUI();
    sfx('toggle-on');
    const label = mode === 'auto' ? '自动检测' : mode === 'touch' ? '强制触屏' : '强制桌面';
    toast(`移动端适配 · ${label}`, 'info');
  });
  for (const control of sensitivityControls) {
    control.input.addEventListener('input', () => {
      const raw = Number(control.input.value);
      const value =
        control.key === 'joystickDeadzone'
          ? Math.min(0.3, Math.max(0, raw / 100))
          : Math.min(2, Math.max(0.3, raw / 100));
      state.sensitivity[control.key] = value;
      control.output.textContent = `${Math.round(raw)}%`;
      persistControlSettings();
    });
  }
  resetSettingsBtn.addEventListener('click', resetSettings);

  nicknameInput.addEventListener('input', () => {
    nicknameInput.classList.remove('is-invalid');
    updateNicknameCount();
    setNicknameMessage('修改后点击「保存昵称」生效（1–12 个字符）', 'info');
  });
  nicknameInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    saveNickname();
  });
  nicknameSaveBtn.addEventListener('click', saveNickname);

  // 控制方案切换（底盘控制 1/2 · 炮台控制 1/2）
  hullModesEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-hull-mode]');
    const mode = btn?.dataset.hullMode;
    if (mode === 'wasd' || mode === 'tracks') selectHullMode(mode);
  });
  turretModesEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('button[data-turret-mode]');
    const mode = btn?.dataset.turretMode;
    if (mode === 'mouse' || mode === 'keys') selectTurretMode(mode);
  });

  // 按键绑定：点击键位按钮进入改键捕获
  keysEl.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const actionBtn = target?.closest<HTMLButtonElement>('button[data-bind-action]');
    if (actionBtn) {
      state.capturingMouseFire = false;
      state.capturingAction = actionBtn.dataset.bindAction as ActionId;
      sfx('key-capture');
      setBindMessage('请按下新按键（Esc 取消，Backspace / Delete 清空绑定）', 'info');
      renderControlUI();
      return;
    }
    const mouseBtn = target?.closest<HTMLButtonElement>('button[data-bind-mouse-fire]');
    if (mouseBtn) {
      state.capturingAction = null;
      state.capturingMouseFire = true;
      sfx('key-capture');
      setBindMessage('正在为「鼠标开火键」改键：请按下鼠标左键 / 中键 / 右键（Esc 取消）', 'info');
      renderControlUI();
    }
  });

  bindUndoBtn.addEventListener('click', undoBind);
  bindResetBtn.addEventListener('click', resetBindings);

  // 键盘改键捕获：KeyboardEvent.code 写入绑定；Esc 取消，Backspace / Delete 清空绑定
  document.addEventListener('keydown', (e) => {
    if (state.capturingAction) {
      e.preventDefault();
      const action = state.capturingAction;
      if (e.code === 'Escape') {
        state.capturingAction = null;
        sfx('back');
        setBindMessage('已取消改键', 'info');
        renderControlUI();
        return;
      }
      if (e.repeat) return;
      const code = e.code === 'Backspace' || e.code === 'Delete' ? '' : e.code;
      applyRebind(action, code);
      return;
    }
    if (state.capturingMouseFire && e.code === 'Escape') {
      e.preventDefault();
      state.capturingMouseFire = false;
      sfx('back');
      setBindMessage('已取消改键', 'info');
      renderControlUI();
    }
  });

  // 鼠标开火键捕获：按下鼠标左 / 中 / 右键写入
  document.addEventListener('mousedown', (e) => {
    if (!state.capturingMouseFire) return;
    if (!isMouseFireButton(e.button)) return;
    e.preventDefault();
    state.capturingMouseFire = false;
    if (state.mouseFireButton === e.button) {
      sfx('back');
      setBindMessage('鼠标开火键未变化', 'info');
      renderControlUI();
      return;
    }
    state.prevSnapshot = { bindings: { ...state.bindings }, mouseFireButton: state.mouseFireButton };
    state.mouseFireButton = e.button;
    sfx('key-bound');
    setBindMessage(
      `鼠标开火键已改为 ${formatMouseButton(e.button)}（炮台控制 1 ${state.turretMode === 'mouse' ? '当前生效' : '待命'}）`,
      'ok',
    );
    renderControlUI();
  });

  // 点击其它区域取消键盘改键捕获
  document.addEventListener('pointerdown', (e) => {
    const target = e.target as HTMLElement | null;
    if (state.capturingAction) {
      if (target?.closest('.mn-key-btn[data-bind-action]')) return;
      state.capturingAction = null;
      renderControlUI();
    }
    if (state.capturingMouseFire && target?.closest('.mn-key-btn[data-bind-action], #mn-bind-undo, #mn-bind-reset')) {
      state.capturingMouseFire = false;
      renderControlUI();
    }
  });
}

/* ───────────────────────── 事件绑定 ───────────────────────── */

for (const btn of navBtns) {
  btn.addEventListener('click', () => {
    sfx('click');
    const screen = btn.dataset.screen;
    if (LOCAL_MODE && screen === 'match') {
      toast('本地版无法联机 · 联机需要联网（请使用在线版）', 'warn');
      goScreen('match');
      return;
    }
    if (isScreenId(screen)) goScreen(screen);
  });
}
for (const btn of gotoBtns) {
  btn.addEventListener('click', () => {
    sfx('click');
    const target = btn.dataset.goto;
    if (LOCAL_MODE && target === 'match') {
      toast('本地版无法联机 · 联机需要联网（请使用在线版）', 'warn');
      goScreen('match');
      return;
    }
    if (isScreenId(target)) goScreen(target);
  });
}
$('mn-top-settings').addEventListener('click', () => {
  sfx('click');
  goScreen('settings');
});

// 顶栏声音按钮：未解锁时点击 = 开启声音；已解锁时点击 = 静音 / 取消静音
soundBtn.addEventListener('click', () => {
  if (!audio.isUnlocked) {
    unlockAudio();
    return;
  }
  state.muted = !state.muted;
  mutedCheck.checked = state.muted;
  syncAudioVolumes();
  updateSoundButton();
  sfx(state.muted ? 'toggle-off' : 'toggle-on');
  toast(state.muted ? '已静音' : '已取消静音', 'info');
});

// 首次用户手势（点击 / 按键）解锁音频并开始当前界面配乐；声音按钮由自身 click 处理
document.addEventListener(
  'pointerdown',
  (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('#mn-top-sound')) return;
    unlockAudio();
  },
  { capture: true },
);
document.addEventListener(
  'keydown',
  () => {
    unlockAudio();
  },
  { capture: true },
);

// 悬停轻触音：导航 / 主行动按钮 / 顶栏图标按钮 / 坦克库卡片 / 难度与地图卡片
const hoverTargets: Element[] = [
  ...navBtns,
  ...gotoBtns,
  ...Array.from(document.querySelectorAll('.mn-cta, .mn-icon-btn, .mn-pick-card, .mn-choice, .mn-map')),
];
for (const el of hoverTargets) el.addEventListener('pointerenter', hoverSfx);

matchStartBtn.addEventListener('click', startMatch);
matchCancelBtn.addEventListener('click', () => cancelMatch());
matchLeaveBtn.addEventListener('click', () => cancelMatch());
matchEnterBtn.addEventListener('click', enterMatch);

botStartBtn.addEventListener('click', () => {
  state.botDeploying = true;
  syncBotUI();
  sfx('deploy');
  const diff = currentDifficulty();
  const map = mapMetaOf(state.botMapBiome);
  toast(`人机对战已就绪 · ${diff.name} AI · ${map.name}`, 'ok');
});
botBackBtn.addEventListener('click', () => {
  state.botDeploying = false;
  syncBotUI();
  sfx('back');
});
$('mn-bot-enter').addEventListener('click', () => {
  sfx('ready');
  toast('正在进入战场…', 'ok');
  const neuralParam =
    state.botTactic === 'neural-mixed' ? 'mixed' : neuralStyleOfProgram(state.botTactic)?.id ?? null;
  enterBattle(state.botMapBiome, {
    bot: '1',
    botEnemies: String(state.botEnemies),
    botDifficulty: state.botDifficulty,
    ...(neuralParam ? { botNeural: neuralParam } : {}),
    ...(state.botTactic === 'auto' || neuralParam ? {} : { botTactic: state.botTactic }),
  });
});


/* ───────────────────────── 主循环 ───────────────────────── */

let lastFrame = performance.now();


function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const time = now / 1000;

  if (state.screen === 'home') {
    drawShowcase(heroCanvas, {
      cx: 290,
      cy: 226,
      scale: 2.3,
      weaponAngle: -0.24 + 0.26 * Math.sin(time * 0.8),
      time,
      sweepRadius: 196,
    });
  } else if (state.screen === 'garage') {
    drawShowcase(garageCanvas, {
      cx: 230,
      cy: 188,
      scale: 1.85,
      weaponAngle: -0.22 + 0.2 * Math.sin(time * 0.8),
      time,
      sweepRadius: 150,
    });
  } else if (state.screen === 'match') {
    if (state.matchPhase === 'searching') {
      state.matchElapsed += dt;
      matchElapsedEl.textContent = fmtTime(state.matchElapsed);
      drawMatchRadar(time);

    }
  } else if (state.screen === 'settings') {
    drawNicknamePreview(now);
  }

  requestAnimationFrame(tick);
}

/* ───────────────────────── 初始化 ───────────────────────── */

// 账号系统（本地账号仓库：唯一 UID + 账号 + 加盐哈希密码；正式环境可替换为后端接口）
const accountStore = createAccountStore();
const avatarEl = $<HTMLElement>('mn-avatar');
const playerNameEl = $<HTMLElement>('mn-player-name');
const playerMetaEl = $<HTMLElement>('mn-player-meta');

/** 把当前会话（账号 / 游客 / 未登录）同步到顶栏玩家卡：头像取 UID 末两位，昵称取昵称档案 */
function applyAccountToTopbar(): void {
  renderCareerStats();
  const session = accountStore.getSession();
  const account = accountStore.getCurrentAccount();
  if (account) {
    avatarEl.textContent = account.uid.slice(-2);
    playerNameEl.textContent = playerNickname;
    playerMetaEl.textContent = `UID ${account.uid} · Lv.12`;
    playerNameEl.title = `${playerNickname}（账号 ${account.username}）· UID ${account.uid}`;
    return;
  }
  if (session?.guest) {
    avatarEl.textContent = '访';
    playerNameEl.textContent = playerNickname;
    playerMetaEl.textContent = '游客模式 · 无 UID';
    playerNameEl.title = `游客登录 · 昵称 ${playerNickname} · 不保存进度`;
    return;
  }
  avatarEl.textContent = '--';
  playerNameEl.textContent = '未登录';
  playerMetaEl.textContent = '请先登录账号';
  playerNameEl.title = '未登录';
}

/** 昵称变化后同步所有主界面展示位（匹配对阵卡 / 人机部署卡；顶栏由 applyAccountToTopbar 处理） */
function syncNicknameDisplays(): void {
  matchPlayerName.textContent = playerNickname;
  botPlayerName.textContent = playerNickname;
  if (state.botDeploying) fillBotDeploy();
}

// 联机入口参数：?screen=online&code=XXXXXX
const bootParams = new URLSearchParams(location.search);
const wantsOnline = bootParams.get('screen') === 'online';
const bootOnlineCode = normalizeTankCode(bootParams.get('code') || '');

function enterOnlineFromBoot(): void {
  goScreen('match');
  if (LOCAL_MODE) {
    toast('本地版无法联机 · 联机需要联网（请使用在线版）', 'warn');
    return;
  }
  if (bootOnlineCode.length === 6) void ensureLobby().then((instance) => instance?.joinRoom(bootOnlineCode));
}

/** 本地版界面降级：顶栏标记、提示条与主菜单联机入口文案 */
function applyLocalModeChrome(): void {
  if (!LOCAL_MODE) return;

  const topbar = document.querySelector('.mn-topbar');
  if (topbar && !document.querySelector('.mn-local-bar')) {
    const bar = document.createElement('div');
    bar.className = 'mn-local-bar';
    bar.setAttribute('role', 'note');
    bar.innerHTML = '<b>本地版</b><span>仅支持人机对战 · 联机功能需要联网，请使用在线版</span>';
    topbar.insertAdjacentElement('afterend', bar);
  }

  const onlineBadge = document.querySelector('.mn-online');
  if (onlineBadge) {
    onlineBadge.classList.remove('is-dev');
    onlineBadge.innerHTML = '<i aria-hidden="true"></i>本地版 · 无法联机';
    onlineBadge.setAttribute('title', '本地版仅支持人机对战，联机需要联网');
  }

  const onlineCta = document.querySelector<HTMLButtonElement>('.mn-cta.primary[data-goto="match"]');
  if (onlineCta) {
    onlineCta.classList.add('is-local-disabled');
    onlineCta.title = '本地版无法联机，需要联网';
    const note = onlineCta.querySelector('small');
    if (note) note.textContent = '本地版不提供 · 联机需要联网';
  }

  const railFoot = document.querySelector('.mn-rail-foot span:last-child');
  if (railFoot) railFoot.textContent = 'V1.1 · 本地版';
}

// 登录界面：美术背景画布 + 账号登录 / 注册流程与登录音效接线
document.body.dataset.screen = state.screen;
applyLocalModeChrome();

// 从瞬连游戏库进入时，登录页和顶栏都显示「返回游戏库」入口（纯 DOM 绑定，不需要等待初始化）
const backLibraryBtn = document.getElementById('mn-back-library') as HTMLButtonElement | null;
const loginBackLibrary = document.getElementById('mn-login-back-library') as HTMLAnchorElement | null;
const from = new URLSearchParams(location.search).get('from') || '';
const fromHub = from === 'shunlian' || from === 'platform';
if (backLibraryBtn) {
  backLibraryBtn.hidden = !fromHub;
  backLibraryBtn.addEventListener('click', () => {
    if (isEmbedded()) {
      exitToPlatform();
      return;
    }
    window.location.href = '../../index.html#/game/tank-arena';
  });
}
if (loginBackLibrary) {
  loginBackLibrary.hidden = !fromHub;
  loginBackLibrary.addEventListener('click', (event) => {
    if (!isEmbedded()) return;
    event.preventDefault();
    exitToPlatform();
  });
}
bindEmbedEscape();

// 战斗页结束一局后（横屏战斗壳 iframe）通知刷新生涯数据；普通跳转返回时由启动流程读取；
// bfcache 恢复（浏览器后退）时通过 pageshow 再刷新一次，保证主界面数字始终是真实累计值。
window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  const data = event.data as { type?: string } | null;
  if (data?.type === 'ta-battle-result') renderCareerStats();
});
window.addEventListener('pageshow', () => renderCareerStats());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) renderCareerStats();
});

let loginUi: ReturnType<typeof initLoginScreen> | null = null;
let menuBootStarted = false;

/**
 * 分阶段启动主菜单（新的加载流程）：
 * - 每次重活之前先把真实阶段文案写进加载界面，再让出两帧，保证进度条和文案可见；
 * - 所有初始化都拆成可感知的独立阶段，避免过去「白屏后突然出现界面」的体验；
 * - 加载层由 menu.html 静态预置，模块脚本加载期间也始终有画面。
 */
async function bootMenuUi(): Promise<void> {
  if (menuBootStarted) return;
  menuBootStarted = true;
  console.info(attributionConsoleLine(), ATTRIBUTION.footer);
  registerGameServiceWorker();

  // 菜单入口只做短过渡：轻量加载页不请求爆炸 / 残骸贴图，避免与首屏脚本争抢带宽。
  const boot = LoadingScreen.attach('#boot-screen', { initial: true, decorations: 'lite' });
  boot?.setPlan(['读取档案', '绘制场景', '接入认证', '装配图鉴', '装载配置', '同步控制', '启动终端']);
  boot?.setMode('战术终端启动中');
  const touchDevice =
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    navigator.maxTouchPoints > 0;
  if (touchDevice) {
    const tip = document.getElementById('boot-tip');
    if (tip) tip.textContent = '触屏 · 点击按钮进入 · 战斗内左摇杆驾驶、右侧开火、◀▶ 炮塔转向';
  }

  const advance = async (progress: number, label: string, detail: string): Promise<void> => {
    boot?.setProgress(progress, label, detail);
    await boot?.nextFrame(2);
  };

  try {
    await advance(0.08, '正在读取本地档案…', '恢复指挥官账号与本地会话');
    const bootAccount = accountStore.getCurrentAccount();
    playerNickname = bootAccount
      ? nicknameStore.applyAccount(bootAccount.displayName, bootAccount.uid)
      : accountStore.getSession()?.guest
        ? nicknameStore.applyGuest()
        : nicknameStore.getNickname();
    applyAccountToTopbar();
    syncNicknameDisplays();


    await advance(0.2, '正在绘制登录场景…', '初始化登录界面美术层');
    initLoginArt();

    await advance(0.34, '正在接入身份认证…', '绑定登录 / 注册流程');
    loginUi = initLoginScreen({
      sfx: (id) => sfx(id),
      store: accountStore,
      onSuccess: (payload) => {
        const account = accountStore.getCurrentAccount();
        playerNickname = account
          ? nicknameStore.applyAccount(account.displayName, account.uid)
          : nicknameStore.applyGuest();
        applyAccountToTopbar();
        syncNicknameDisplays();
        if (wantsOnline) enterOnlineFromBoot();
        else goScreen('home');
        if (payload.guest) toast('已以游客身份进入主菜单', 'ok');
        else if (payload.registered) toast(`注册成功 · 你的专属 UID 为 ${payload.uid}`, 'ok');
        else toast(`登录成功 · ${payload.name} · UID ${payload.uid}`, 'ok');
      },
    });
    $('mn-logout').addEventListener('click', () => {
      sfx('back');
      accountStore.logout();
      applyAccountToTopbar();
      goScreen('login');
      loginUi?.reset();
      toast('已退出登录', 'info');
    });

    await advance(0.52, '正在装配坦克图鉴…', '预渲染底盘 / 炮塔 / 武器缩略图');
    buildGarage();

    await advance(0.7, '正在装载作战配置…', '构建人机阵容与操控方案');
    buildBotConfig();
    buildControlScheme();

    await advance(0.84, '正在同步控制方案…', '应用键位、音量与画面设置');
    bindSettings();
    applySelectedSlotToState();
    syncLoadoutTexts();
    syncGarage();
    syncBotUI();
    syncMatchUI();
    syncSettingsUI();
    syncAudioVolumes();
    updateSoundButton();

    await advance(0.94, '正在启动指挥终端…', '准备进入主菜单');
    requestAnimationFrame(tick);
    // 先登记当前界面配乐目标：首次用户手势解锁 AudioContext 后会立即开始播放。
    audio.playMusic(SCREEN_MUSIC[state.screen]);
    // 嵌入游戏库 iframe 时父页面的启动点击可能已提供用户激活；这里尝试自动起播，
    // 若浏览器仍挂起 AudioContext，则保持锁定并等待首次 pointerdown / keydown 恢复。
    void audio.unlock().then(() => {
      syncAudioVolumes();
      updateSoundButton();
    });
    (window as unknown as { __menuUiReady?: boolean; __menuAudio?: MenuAudio }).__menuUiReady = true;
    (window as unknown as { __menuUiReady?: boolean; __menuAudio?: MenuAudio }).__menuAudio = audio;

    // 已有登录会话（账号或游客）时刷新后直接进入主菜单；否则停留在登录界面
    if (accountStore.getSession()) {
      if (wantsOnline) enterOnlineFromBoot();
      else goScreen('home');
    } else if (wantsOnline && bootParams.get('from') === 'platform') {
      // 从游戏库“联机对战”进入：自动以游客身份进入，减少一次点击
      document.getElementById('mn-login-guest')?.click();
    }

    boot?.setProgress(1, '战术终端就绪', '欢迎回来，指挥官');
    boot?.setMode('战术终端就绪');
    await boot?.complete('战术终端就绪', '欢迎回来，指挥官');
    // 菜单已经可交互：通知平台覆盖层提前结束「部署战场」遮罩。
    notifyPlatformReady();
    // 用户选车 / 选图期间空闲下载战斗包，避免进入战斗时才开始拉取 700KB+ 的脚本。
    prefetchBattleAssets();
  } catch (error) {
    console.error('[menu] 初始化失败', error);
    boot?.fail('战术终端初始化失败', error instanceof Error ? error.message : String(error));
  }
}

void bootMenuUi();
