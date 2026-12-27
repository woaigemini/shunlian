/**
 * 战斗地图（beta.html）产品入口：
 * - 页面只保留产品战斗界面：战斗画面、战术雷达、地图视角缩放、探测器状态与战斗控制；
 * - 单人模式：进入战斗前先弹出「车库选择」界面，
 *   玩家从主菜单坦克库的当前出战车库中选择 1 台；
 *   确认后生成本场锁定快照，本次战斗内不可换车（刷新页面沿用锁定）；
 * - 主菜单（menu.html 的匹配 / 人机 / 坦克库）通过地址参数带入战场与配装预选：
 *   ?chassis=&weapon=&weapon2=&detector=&map=&battle=<战斗会话ID>；
 * - 联机模式：由瞬连游戏库配对后进入：
 *   ?online=1&code=<6位房间码>&role=host|guest&map=<biome>
 *   双方通过公共信令重新加入同一个 WebRTC 房间，并自动开始输入锁步对战。
 */
import '../styles.css';
import './beta.css';
import { GameApp } from '../game/GameApp';
import { LoadingScreen } from '../loading/loadingScreen';
import { createDefaultUnitBlueprint, type UnitBlueprint } from '../unit';
import { getMapMeta, isBiomePresetId } from '../maps';
import { findMatchingSlotId, loadActiveGarage, type GaragePreset } from '../garage/garageModel';
import { readBattleGarageLock, writeBattleGarageLock, type BattleGarageLock } from '../game/garageBattle';
import { showGarageSelect } from '../game/garageSelect';
import { formatKeyCode, type KeyBindings } from '../controlDebug/bindings';
import { isDetectorOperational } from '../turret/detector';
import { bindEmbedEscape, exitToPlatform, isEmbedded, withEmbedParams } from '../platform/embed';
import { BOT_DIFFICULTIES, BOT_TACTICS, type BotDifficultyId, type BotTacticId } from '../game/bot/tactics';
import type { DetectorRuntime } from '../game/sim';
import type { OnlineStatus } from '../net/onlineTypes';

function must<T>(el: T | null, message: string): T {
  if (!el) throw new Error(message);
  return el;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** GameApp 只读内部运行态（用于刷新产品 HUD 读数） */
interface GameHudInternals {
  sim: { player: { detector: DetectorRuntime | null } };
  bindings: KeyBindings;
}

const query = new URLSearchParams(window.location.search);
const onlineMode = query.get('online') === '1';
const onlineCode = (query.get('code') || '').trim();
const onlineRole = query.get('role') === 'guest' ? 'guest' : 'host';
const queryMap = query.get('map');
const singleMapBiome = queryMap && isBiomePresetId(queryMap) ? queryMap : null;
const onlineMap = singleMapBiome ?? 'desert';
const queryDifficulty = query.get('botDifficulty');
const botDifficulty: BotDifficultyId =
  BOT_DIFFICULTIES.some((entry) => entry.id === queryDifficulty) ? (queryDifficulty as BotDifficultyId) : 'normal';
const queryTactic = query.get('botTactic');
const botTactic: BotTacticId | null =
  queryTactic && BOT_TACTICS.some((entry) => entry.id === queryTactic) ? (queryTactic as BotTacticId) : null;
const botEnemies = Math.min(3, Math.max(1, Number(query.get('botEnemies')) || 1));
/** 战斗会话种子：同一场刷新不变，不同场次自动分配不同的 AI 作战程序 */
const botTacticSeed = [...(query.get('battle') || 'single')].reduce(
  (sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0,
  0,
);

const zoomOutBtn = must(document.getElementById('beta-zoom-out'), '缺少缩小按钮') as HTMLButtonElement;
const zoomInBtn = must(document.getElementById('beta-zoom-in'), '缺少放大按钮') as HTMLButtonElement;
const zoomValueBtn = must(document.getElementById('beta-zoom-value'), '缺少倍率显示') as HTMLButtonElement;
const zoomFitBtn = must(document.getElementById('beta-zoom-fit'), '缺少全图按钮') as HTMLButtonElement;
const mapNameEl = document.getElementById('beta-map-name');
const detPanel = document.getElementById('beta-detector');
const detTypeEl = document.getElementById('beta-detector-type');
const detStateEl = document.getElementById('beta-detector-state');
const detBarEl = document.getElementById('beta-detector-bar');
const detContactsEl = document.getElementById('beta-detector-contacts');
const detHintEl = document.getElementById('beta-detector-hint');

const onlineOverlay = document.getElementById('online-overlay');
const onlineTitle = document.getElementById('online-title');
const onlineDetail = document.getElementById('online-detail');
const onlineCodeEl = document.getElementById('online-code');
const onlineSpinner = document.getElementById('online-spinner');
const onlineBack = document.getElementById('online-back');
const garageChip = document.getElementById('beta-garage-chip');
const garageSelectOverlay = document.getElementById('garage-select-overlay');
const busyEl = document.getElementById('game-busy');
const busyLabelEl = document.getElementById('game-busy-label');
const homeLink = document.getElementById('beta-home-link') as HTMLAnchorElement | null;
const fromPlatform = query.get('from') === 'platform' || isEmbedded();

/** 战场重建（换图 / 重置）时的轻量忙碌提示 */
function setBattleBusy(busy: boolean, label?: string): void {
  if (!busyEl) return;
  if (label && busyLabelEl) busyLabelEl.textContent = label;
  busyEl.hidden = !busy;
}

/** 已收到的联机状态：加载界面退场后据此决定是否补一条“正在连接” */
let onlineStatusSeen: OnlineStatus | null = null;

/** 非联机模式下保留平台来源标记，返回主菜单后仍能回到游戏库 */
if (!onlineMode && homeLink && fromPlatform) {
  homeLink.href = withEmbedParams('./menu.html?from=platform');
  homeLink.title = '返回主菜单（瞬连游戏库入口）';
}

function platformHomeUrl(): string {
  return '../../index.html#/game/tank-arena';
}

/** 联机模式：顶部返回链接改为“返回游戏库” */
function setupOnlineChrome(): void {
  if (!onlineMode) return;
  if (homeLink) {
    homeLink.href = platformHomeUrl();
    homeLink.title = '返回瞬连游戏库';
    const label = homeLink.querySelector('span');
    if (label) label.textContent = '返回游戏库';
    if (isEmbedded()) {
      homeLink.addEventListener('click', (event) => {
        event.preventDefault();
        exitToPlatform();
      });
    }
  }
  document.body.classList.add('is-online');
  if (mapNameEl) {
    mapNameEl.textContent = '联机对战 · ' + getMapMeta(onlineMap).name;
  }
  if (onlineCodeEl) onlineCodeEl.textContent = onlineCode || '------';
}

function setOnlineOverlay(visible: boolean): void {
  if (onlineOverlay) onlineOverlay.hidden = !visible;
}

function showOnlineStatus(status: OnlineStatus, detail?: string): void {
  onlineStatusSeen = status;
  if (!onlineMode) return;
  if (status === 'playing') {
    setOnlineOverlay(false);
    return;
  }
  setOnlineOverlay(true);
  if (onlineSpinner) onlineSpinner.style.display = status === 'peer-left' || status === 'error' ? 'none' : 'flex';
  if (onlineBack) onlineBack.style.display = status === 'peer-left' || status === 'error' ? 'inline-block' : 'none';

  switch (status) {
    case 'connecting':
      if (onlineTitle) onlineTitle.textContent = '正在接入联机房间…';
      if (onlineDetail) onlineDetail.textContent = '通过公共 MQTT / Nostr 信令握手，随后建立 WebRTC 直连';
      break;
    case 'waiting':
      if (onlineTitle) onlineTitle.textContent = '等待对手进入房间…';
      if (onlineDetail) onlineDetail.textContent = '对方打开同一房间码后会自动开始，请保持此页面打开';
      break;
    case 'syncing':
      if (onlineTitle) onlineTitle.textContent = '正在同步战场…';
      if (onlineDetail) onlineDetail.textContent = detail || '正在等待对手的输入帧';
      break;
    case 'peer-left':
      if (onlineTitle) onlineTitle.textContent = '对手已断开连接';
      if (onlineDetail) onlineDetail.textContent = detail || '本局无法继续，可以返回游戏库重新匹配';
      break;
    case 'error':
      if (onlineTitle) onlineTitle.textContent = '联机连接失败';
      if (onlineDetail) onlineDetail.textContent = detail || '请检查网络后返回游戏库重试';
      break;
  }
}

setupOnlineChrome();
onlineBack?.addEventListener('click', (event) => {
  if (isEmbedded()) {
    event.preventDefault();
    exitToPlatform();
    return;
  }
  window.location.href = platformHomeUrl();
});

let battleApp: GameApp | null = null;
/** 当前页面的加载界面句柄（静态骨架由 beta.html 预置） */
let bootScreen: LoadingScreen | null = null;

/** 顶栏显示当前战场名称（与菜单选图保持同步） */
function refreshMapName(): void {
  if (!mapNameEl || onlineMode) return;
  const sel = document.getElementById('g-map');
  if (sel instanceof HTMLSelectElement && sel.selectedOptions[0]) {
    const text = sel.selectedOptions[0].textContent ?? '';
    const modeLabel = botEnemies > 1 ? ` · ${botEnemies}v${botEnemies}` : '';
    mapNameEl.textContent = text ? `战场 · ${text}${modeLabel}` : '战斗地图';
  }
}

/**
 * 解析本场战斗会话 ID：
 * - 菜单每次进入战斗都会生成新的 ?battle=…，用于「每场战斗重新选车」；
 * - 直接打开 / 刷新 beta.html 时沿用地址栏里的 ID；没有则生成一个并写回地址栏，
 *   保证刷新页面仍恢复同一场战斗的车库锁定。
 */
function resolveBattleId(): string {
  const existing = (query.get('battle') || '').trim();
  if (existing) return existing;
  const generated = `battle-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('battle', generated);
    window.history.replaceState(null, '', url);
  } catch {
    // 地址栏不可写时仍使用内存中的 battleId
  }
  return generated;
}

/** 菜单 URL 带来的配装 → 车库中默认高亮的车位 */
function preselectGarageSlot(garage: GaragePreset): string | null {
  return findMatchingSlotId(garage, {
    chassis: query.get('chassis'),
    weapon: query.get('weapon'),
    secondaryWeapon: query.has('weapon2') ? query.get('weapon2') : undefined,
    detector: query.get('detector'),
  });
}

/** 顶栏「本场出战」徽标：显示锁定坦克并提示本场不可更换 */
function updateGarageChip(lock: BattleGarageLock | null): void {
  if (!garageChip) return;
  if (!lock) {
    garageChip.hidden = true;
    garageChip.textContent = '';
    garageChip.title = '';
    return;
  }
  garageChip.hidden = false;
  garageChip.textContent = `本场出战 · ${lock.slotLabel} · ${lock.blueprint.name}`;
  garageChip.title = `${lock.garageName} · 本场车库已锁定，下一场战斗可重新选择`;
}

/** 单车战斗启动：所选坦克蓝图 + 战场；GameApp 分阶段初始化并驱动加载界面 */
async function launchSingleBattle(
  blueprint?: UnitBlueprint,
  lock: BattleGarageLock | null = null,
): Promise<void> {
  bootScreen?.setProgress(
    0.06,
    '正在装配出战坦克…',
    lock ? `${lock.slotLabel} · ${lock.blueprint.name}` : '使用当前配装',
  );
  await bootScreen?.nextFrame(2);

  const eliteChassis =
    botDifficulty === 'easy' ? 'armored-car' : botDifficulty === 'normal' ? 'medium-tank' : 'heavy-tank';
  const enemyBlueprints = Array.from({ length: botEnemies }, (_, index) =>
    createDefaultUnitBlueprint(index === 0 ? eliteChassis : index === 1 ? 'medium-tank' : 'light-tank'),
  );
  const app = new GameApp({
    ...(blueprint ? { blueprint } : {}),
    ...(singleMapBiome ? { map: singleMapBiome } : {}),
    team: {
      enemies: botEnemies,
      allies: Math.max(0, botEnemies - 1),
      difficulty: botDifficulty,
      enemyBlueprints,
      allyBlueprints: [createDefaultUnitBlueprint('medium-tank'), createDefaultUnitBlueprint('medium-tank')],
      tacticSeed: botTacticSeed,
      ...(botTactic ? { enemyTactics: [botTactic] } : {}),
    },
    onBusy: setBattleBusy,
  });
  await app.init({
    onStage: (progress, label, detail) => {
      bootScreen?.setProgress(0.1 + progress * 0.84, label, detail);
    },
  });

  battleApp = app;
  updateGarageChip(lock);
  refreshMapName();
  document.getElementById('g-map')?.addEventListener('change', () => {
    refreshMapName();
  });
  syncHud();
  bootScreen?.setProgress(1, '战场就绪', '正在进入战场');
  await bootScreen?.complete('战场就绪', '正在进入战场');
}

/** 车库确认后：重新拉起加载界面，部署所选坦克 */
async function startLockedBattle(lock: BattleGarageLock): Promise<void> {
  bootScreen?.show({
    variant: 'battle',
    mode: `人机对战 · ${botEnemies}v${botEnemies} · 出战锁定`,
    meta: {
      map: getMapMeta(singleMapBiome ?? 'desert').name,
      mode: `人机对战 · ${botEnemies}v${botEnemies}`,
      vehicle: `${lock.slotLabel} · ${lock.blueprint.name}`,
    },
    minVisibleMs: 700,
  });
  bootScreen?.setPlan(['装配坦克', '生成地形', '绘制纹理', '部署单位', '进入战场']);
  try {
    await launchSingleBattle(lock.blueprint, lock);
  } catch (error) {
    console.error('[beta] 战场部署失败', error);
    bootScreen?.fail('战场部署失败', error instanceof Error ? error.message : String(error));
  }
}

/** 单机模式启动：已有本场锁定则直接进入，否则先加载车库选择界面 */
async function bootSingleBattle(): Promise<void> {
  const battleId = resolveBattleId();
  const locked = readBattleGarageLock(battleId);
  bootScreen?.setPlan(['准备车库', '生成地形', '绘制纹理', '部署单位', '进入战场']);
  bootScreen?.setMode(`人机对战 · ${botEnemies}v${botEnemies} · 战场部署`);
  bootScreen?.setMeta({
    map: getMapMeta(singleMapBiome ?? 'desert').name,
    mode: `人机对战 · ${botEnemies}v${botEnemies}`,
    vehicle: locked?.blueprint.name ?? '车库整备中',
  });

  if (locked) {
    await launchSingleBattle(locked.blueprint, locked);
    return;
  }

  if (!garageSelectOverlay) {
    await launchSingleBattle();
    return;
  }

  const garage = loadActiveGarage();
  bootScreen?.setProgress(0.18, '正在准备出战车库…', '预渲染候选坦克与配装数据');
  await bootScreen?.nextFrame(2);

  showGarageSelect(garageSelectOverlay, {
    garage,
    battleId,
    preselectSlotId: preselectGarageSlot(garage),
    mapName: singleMapBiome ? getMapMeta(singleMapBiome).name : undefined,
    onConfirm: (lock) => {
      writeBattleGarageLock(lock);
      void startLockedBattle(lock);
    },
  });

  bootScreen?.setProgress(0.92, '车库就绪', '请选择本场出战坦克');
  await bootScreen?.complete('车库就绪', '请选择本场出战坦克');
}

/** 联机模式：双方使用完全相同的标准配装与地图，保证输入锁步模拟一致 */
async function createOnlineBattle(): Promise<void> {
  bootScreen?.setPlan(['校准终端', '生成地形', '绘制纹理', '部署单位', '载入联机']);
  bootScreen?.setMode('P2P 联机 · 战场部署');
  bootScreen?.setMeta({
    map: getMapMeta(onlineMap).name,
    mode: 'P2P 联机',
    vehicle: '标准中型坦克',
  });

  const app = new GameApp({
    map: onlineMap,
    blueprint: createDefaultUnitBlueprint('medium-tank'),
    enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
    online: {
      code: onlineCode,
      role: onlineRole,
      onStatus: showOnlineStatus,
    },
    onBusy: setBattleBusy,
  });
  await app.init({
    onStage: (progress, label, detail) => {
      bootScreen?.setProgress(0.08 + progress * 0.86, label, detail);
    },
  });

  battleApp = app;
  syncHud();
  await bootScreen?.complete('战场就绪', '正在接入联机房间');
  if (!onlineStatusSeen) showOnlineStatus('connecting');
}

zoomOutBtn.addEventListener('click', () => {
  battleApp?.adjustZoom(-1);
  zoomOutBtn.blur();
});
zoomInBtn.addEventListener('click', () => {
  battleApp?.adjustZoom(1);
  zoomInBtn.blur();
});
zoomValueBtn.addEventListener('click', () => {
  battleApp?.resetZoom();
  zoomValueBtn.blur();
});
zoomFitBtn.addEventListener('click', () => {
  // 全图：缩小到整张地图刚好可见
  battleApp?.fitZoom();
  zoomFitBtn.blur();
});

/** 每帧刷新产品 HUD：地图视角倍率 + 转盘探测器状态面板 */
function syncHud(): void {
  const app = battleApp;
  if (!app) return;

  const zoom = app.getZoom();
  const zoomText = `${zoom >= 0.995 ? zoom.toFixed(1) : zoom.toFixed(2)}×`;
  if (zoomValueBtn.textContent !== zoomText) zoomValueBtn.textContent = zoomText;
  const offDefault = Math.abs(zoom - 1) > 0.02;
  if (zoomValueBtn.classList.contains('zoomed') !== offDefault) zoomValueBtn.classList.toggle('zoomed', offDefault);
  const atFit = zoom <= app.getMinZoom() + 0.02;
  if (zoomFitBtn.classList.contains('active') !== atFit) zoomFitBtn.classList.toggle('active', atFit);

  if (!detPanel || !detTypeEl || !detStateEl || !detBarEl || !detContactsEl || !detHintEl) return;
  const internals = app as unknown as GameHudInternals;
  const det = internals.sim.player.detector;
  const keyLabel = internals.bindings.detector ? formatKeyCode(internals.bindings.detector) : '';

  if (!det) {
    detPanel.dataset.state = 'none';
    detTypeEl.textContent = '未安装';
    detStateEl.textContent = '未安装探测器';
    detBarEl.style.width = '0%';
    detContactsEl.textContent = '前往主菜单「坦克库」装配红外 / 雷达探测器';
    detHintEl.textContent = '装配后按住探测键启动扫描';
    return;
  }

  detTypeEl.textContent = det.kind === 'infrared' ? '红外探测器' : '雷达探测器';

  if (!isDetectorOperational(det.state)) {
    detPanel.dataset.state = 'destroyed';
    detStateEl.textContent = '探测器已被击毁';
    detBarEl.style.width = '0%';
    detContactsEl.textContent = '已从转盘脱落 · 坦克重生后自动恢复';
    detHintEl.textContent = keyLabel ? `按住 ${keyLabel} 可重新探测` : '探测键未绑定';
    return;
  }

  const frame = det.frame;
  const phase = frame?.phase ?? det.state.phase;
  const activeLeft = frame?.activeLeft ?? det.state.activeLeft;
  const cooldownLeft = frame?.cooldownLeft ?? det.state.cooldownLeft;
  const contacts = frame?.contacts ?? [];
  const contactText = contacts
    .map(
      (c) =>
        `${c.trackId}${c.iff === 'enemy' ? '·敌' : c.iff === 'friendly' ? '·友' : ''} ${c.distance.toFixed(1)}格`,
    )
    .join(' / ');
  detHintEl.textContent = keyLabel
    ? `按住 ${keyLabel} 探测 · 松开或到点后进入冷却`
    : '探测键未绑定（可在操控展示台设置）';

  if (phase === 'active') {
    detPanel.dataset.state = 'active';
    detStateEl.textContent = `探测中 ${Math.max(0, activeLeft).toFixed(1)}s`;
    const total = Math.max(0.01, det.spec.maxActiveTime);
    detBarEl.style.width = `${Math.round(clamp01(activeLeft / total) * 100)}%`;
    detContactsEl.textContent =
      contacts.length > 0 ? `接触 ${contacts.length} · ${contactText}` : '接触 0 · 正在扫描范围目标…';
  } else if (phase === 'cooldown') {
    detPanel.dataset.state = 'cooldown';
    detStateEl.textContent = `冷却 ${Math.max(0, cooldownLeft).toFixed(1)}s`;
    const total = Math.max(0.01, det.spec.cooldown);
    detBarEl.style.width = `${Math.round(clamp01(1 - cooldownLeft / total) * 100)}%`;
    detContactsEl.textContent =
      contacts.length > 0 ? `残留接触 ${contacts.length} · ${contactText}` : '接触 0 · 冷却结束后可再次探测';
  } else {
    detPanel.dataset.state = 'ready';
    detStateEl.textContent = '就绪';
    detBarEl.style.width = '0%';
    detContactsEl.textContent = keyLabel
      ? `按住 ${keyLabel} 启动扫描 · 探测范围与接触会直接显示在战场上`
      : '探测键未绑定（可在操控展示台设置）';
  }
}

let hudLastTime = 0;
function hudLoop(now = 0): void {
  // HUD 只需 10 Hz：避免每帧读写 DOM 与格式化文本
  if (now - hudLastTime >= 100) {
    hudLastTime = now;
    syncHud();
  }
  requestAnimationFrame(hudLoop);
}

/** 战场入口启动：接管静态加载层，按模式走车库选择或联机加载流程 */
async function runBoot(): Promise<void> {
  bootScreen = LoadingScreen.attach('#boot-screen', { initial: true });
  try {
    if (onlineMode) await createOnlineBattle();
    else await bootSingleBattle();
  } catch (error) {
    console.error('[beta] 战场初始化失败', error);
    bootScreen?.fail('战场部署失败', error instanceof Error ? error.message : String(error));
  }
}

void runBoot();
requestAnimationFrame(hudLoop);
bindEmbedEscape();
