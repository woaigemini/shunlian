/**
 * 战斗地图（beta.html）产品入口：
 * - 页面只保留产品战斗界面：战斗画面、战术雷达、地图视角缩放、探测器状态与战斗控制；
 * - 单人模式：战场地图与坦克配装由主菜单（menu.html 的匹配 / 人机 / 坦克库）通过地址参数带入：
 *   ?chassis=&weapon=&detector=&map=；
 * - 联机模式：由瞬连游戏库配对后进入：
 *   ?online=1&code=<6位房间码>&role=host|guest&map=<biome>
 *   双方通过公共信令重新加入同一个 WebRTC 房间，并自动开始输入锁步对战。
 */
import '../styles.css';
import './beta.css';
import { GameApp } from '../game/GameApp';
import { createDefaultUnitBlueprint } from '../unit';
import { getMapMeta, isBiomePresetId } from '../maps';
import { formatKeyCode, type KeyBindings } from '../controlDebug/bindings';
import { isDetectorOperational } from '../turret/detector';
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
const onlineMap = queryMap && isBiomePresetId(queryMap) ? queryMap : 'desert';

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
const homeLink = document.getElementById('beta-home-link') as HTMLAnchorElement | null;
const fromPlatform = query.get('from') === 'platform';

/** 非联机模式下保留平台来源标记，返回主菜单后仍能回到游戏库 */
if (!onlineMode && homeLink && fromPlatform) {
  homeLink.href = './menu.html?from=platform';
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
onlineBack?.addEventListener('click', () => {
  window.location.href = platformHomeUrl();
});

let battleApp: GameApp | null = null;
let launchParamsApplied = false;

/**
 * 应用主菜单传入的启动参数（?chassis=&weapon=&detector=&map=）：
 * 通过触发隐藏配置控件（#g-profile / #g-weapons / #g-detector / #g-map）的 change 事件，
 * 复用 GameApp 既有切配逻辑，不另建一套状态。
 */
function applyLaunchParams(): void {
  if (launchParamsApplied || onlineMode) return;
  launchParamsApplied = true;
  const params = new URLSearchParams(window.location.search);
  if ([...params.keys()].length === 0) return;

  const pickSelect = (id: string, value: string | null): HTMLSelectElement | null => {
    if (value === null) return null;
    const el = document.getElementById(id);
    if (!(el instanceof HTMLSelectElement)) return null;
    if (!Array.from(el.options).some((opt) => opt.value === value)) return null;
    el.value = value;
    return el;
  };
  const fireChange = (el: HTMLSelectElement | null): void => {
    if (el) el.dispatchEvent(new Event('change'));
  };

  // 顺序：底盘（切底盘会用默认配装重填）→ 主武器 → 探测器 → 地图
  fireChange(pickSelect('g-profile', params.get('chassis')));

  if (params.has('weapon')) {
    const weaponSelect = document.querySelector<HTMLSelectElement>('#g-weapons select');
    const weapon = params.get('weapon') ?? '';
    if (weaponSelect && Array.from(weaponSelect.options).some((opt) => opt.value === weapon)) {
      weaponSelect.value = weapon;
      weaponSelect.dispatchEvent(new Event('change'));
    }
  }

  if (params.has('detector')) {
    fireChange(pickSelect('g-detector', params.get('detector') ?? ''));
  }

  fireChange(pickSelect('g-map', params.get('map')));
}

/** 顶栏显示当前战场名称（与菜单选图保持同步） */
function refreshMapName(): void {
  if (!mapNameEl || onlineMode) return;
  const sel = document.getElementById('g-map');
  if (sel instanceof HTMLSelectElement && sel.selectedOptions[0]) {
    const text = sel.selectedOptions[0].textContent ?? '';
    mapNameEl.textContent = text ? `战场 · ${text}` : '战斗地图';
  }
}

function getBattleApp(): GameApp {
  if (!battleApp) {
    if (onlineMode) {
      // 联机模式：双方使用完全相同的标准配装与地图，保证输入锁步模拟一致
      const onlineBlueprint = createDefaultUnitBlueprint('medium-tank');
      battleApp = new GameApp({
        map: onlineMap,
        blueprint: onlineBlueprint,
        enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
        online: {
          code: onlineCode,
          role: onlineRole,
          onStatus: showOnlineStatus,
        },
      });
    } else {
      battleApp = new GameApp();
      applyLaunchParams();
      refreshMapName();
      document.getElementById('g-map')?.addEventListener('change', () => {
        refreshMapName();
      });
    }
  }
  return battleApp;
}

zoomOutBtn.addEventListener('click', () => {
  getBattleApp().adjustZoom(-1);
  zoomOutBtn.blur();
});
zoomInBtn.addEventListener('click', () => {
  getBattleApp().adjustZoom(1);
  zoomInBtn.blur();
});
zoomValueBtn.addEventListener('click', () => {
  getBattleApp().resetZoom();
  zoomValueBtn.blur();
});
zoomFitBtn.addEventListener('click', () => {
  // 全图：缩小到整张地图刚好可见
  getBattleApp().fitZoom();
  zoomFitBtn.blur();
});

/** 每帧刷新产品 HUD：地图视角倍率 + 转盘探测器状态面板 */
function syncHud(): void {
  const app = getBattleApp();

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

function hudLoop(): void {
  syncHud();
  requestAnimationFrame(hudLoop);
}

getBattleApp();
if (onlineMode) showOnlineStatus('connecting');
syncHud();
requestAnimationFrame(hudLoop);
