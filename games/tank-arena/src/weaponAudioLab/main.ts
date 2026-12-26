import './lab.css';
import { WEAPON_CATALOG, WEAPON_ORDER, buildTurretLoadoutFromWeapon, type WeaponKind, type WeaponSpec } from '../weapons/index';
import { weaponCycleDuration } from '../weapons/formulas';
import { WEAPON_MODELS, weaponMuzzlePoint } from '../weapons/weaponModel';
import { paintWeaponFire } from '../weapons/weaponFireTexture';
import {
  createFireFeedbackController,
  type WeaponFireFeedback,
  type WeaponFireVisualState,
} from '../weapons/fireFeedback';
import { WeaponAudioPlayer } from '../weapons/weaponAudioPlayer';
import { turretMaxTurnAcceleration, evaluateTurret, type TurretTraverseEvaluation } from '../turret/traverse';
import type { TurretSpecifics } from '../turret/spec';
import { TurretAudioPlayer } from '../turret/turretAudioPlayer';
import {
  computeTraverseTargetOmega,
  getCombatDuration,
  getCombatSceneState,
  wrapAngle,
} from './combatScene';

const weaponPlayer = new WeaponAudioPlayer();
const turretPlayer = new TurretAudioPlayer();

const ACCENTS: Record<WeaponKind, string> = {
  'machine-gun': '#FBBF24',
  'light-cannon': '#A3E635',
  'standard-cannon': '#60A5FA',
  'heavy-cannon': '#F97316',
};

const W = 460;
const H = 238;
const TX = 122; // 炮塔中心 X（靠左留出射界）
const TY = H / 2;
const PX_PER_CELL = 22;

async function unlockBoth(): Promise<void> {
  await Promise.all([weaponPlayer.unlock(), turretPlayer.unlock()]);
}

interface Shell {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  maxDist: number;
  dist: number;
}

interface ImpactDot {
  x: number;
  y: number;
  life: number;
}

interface DemoState {
  kind: 'traverse' | 'combat';
  startPerf: number;
  duration: number;
}

interface WeaponCardUI {
  root: HTMLElement;
  id: WeaponKind;
  weapon: WeaponSpec;
  accent: string;
  turretSpec: TurretSpecifics;
  powerPU: number;
  evalTur: TurretTraverseEvaluation;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  pill: HTMLElement;
  pillText: HTMLElement;
  ammoBox: HTMLElement;
  ammoVal: HTMLElement;
  ammoFill: HTMLElement;
  rpmVal: HTMLElement;
  rpmFill: HTMLElement;
  loadVal: HTMLElement;
  loadFill: HTMLElement;
  singleBtn: HTMLButtonElement;
  holdBtn: HTMLButtonElement;
  reloadBtn: HTMLButtonElement;
  travBtn: HTMLButtonElement;
  demoBtn: HTMLButtonElement;
  modeMouseBtn: HTMLButtonElement;
  modeManualBtn: HTMLButtonElement;
  powerSlider: HTMLInputElement;
  powerVal: HTMLElement;
  omegaSlider: HTMLInputElement;
  omegaVal: HTMLElement;
  specOmegaText: HTMLElement;
  holdLatch: boolean;
  mouseDown: boolean;
  mouseInside: boolean;
  mouseX: number;
  mouseY: number;
  aimMode: 'mouse' | 'manual';
  manualOmega: number; // -1..1
  fallbackAngle: number;
  displayAngle: number;
  demo: DemoState | null;
  lastShotsSeen: number;
  feedback: WeaponFireFeedback;
  shells: Shell[];
  impacts: ImpactDot[];
  tipFlashText: string;
  tipFlashUntil: number;
}

const grid = document.getElementById('weapon-grid');
if (!grid) throw new Error('找不到 #weapon-grid');

function makeBtn(label: string, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`.trim();
  b.textContent = label;
  return b;
}

const cards: WeaponCardUI[] = [];

function buildCard(id: WeaponKind, index: number): WeaponCardUI {
  const weapon = WEAPON_CATALOG[id];
  const accent = ACCENTS[id];
  const turretSpec = buildTurretLoadoutFromWeapon(weapon, { baseMass: 1.0 });
  const powerPU = 0.6;
  const evalTur = evaluateTurret(powerPU, turretSpec);

  const card = document.createElement('article');
  card.className = 'card';
  card.style.setProperty('--accent', accent);
  card.dataset.weapon = id;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `
    <div class="card-title-wrap">
      <span class="card-sub">0${index + 1}</span>
      <h3 class="card-title">${weapon.name}</h3>
      <span class="card-sub">Ø ${weapon.caliberMm} mm</span>
    </div>
    <span class="accent-chip"><i></i>弹速 ${weapon.muzzleVelocity} 格/s · 射程 ${weapon.effectiveRange}</span>
  `;

  const role = document.createElement('div');
  role.className = 'role-line';
  role.textContent = weapon.role;

  const stage = document.createElement('div');
  stage.className = 'stage';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');

  const pill = document.createElement('span');
  pill.className = 'stage-pill';
  pill.innerHTML = '<i></i><span class="pt">就绪 · 移动鼠标试瞄准</span>';
  const pillText = pill.querySelector<HTMLElement>('.pt')!;

  const ammoBox = document.createElement('span');
  ammoBox.className = 'stage-ammo';
  ammoBox.textContent = `${weapon.magazineSize} / ${weapon.magazineSize}`;

  const tip = document.createElement('div');
  tip.className = 'stage-tip';
  tip.textContent = '鼠标移入瞄准 · 按住左键开火（直线弹道 · 撞墙消散）';

  stage.append(canvas, pill, ammoBox, tip);

  const meters = document.createElement('div');
  meters.className = 'meters';
  const mkMeter = (label: string) => {
    const wrap = document.createElement('div');
    wrap.className = 'meter';
    wrap.innerHTML = `<div class="meter-label"><span>${label}</span><span class="mv">0</span></div><div class="meter-track"><div class="meter-fill"></div></div>`;
    meters.append(wrap);
    return {
      val: wrap.querySelector<HTMLElement>('.mv')!,
      fill: wrap.querySelector<HTMLElement>('.meter-fill')!,
    };
  };
  const mAmmo = mkMeter('弹药 / 装填');
  const mRpm = mkMeter('炮塔角速度');
  const mLoad = mkMeter('方向机负载');

  const controls = document.createElement('div');
  controls.className = 'controls';
  const row1 = document.createElement('div');
  row1.className = 'btn-row';
  const singleBtn = makeBtn('单发开火');
  const holdBtn = makeBtn(weapon.magazineSize > 1 ? '按住连射（切换）' : '自动连续击发');
  const reloadBtn = makeBtn('手动装填');
  row1.append(singleBtn, holdBtn, reloadBtn);

  const row2 = document.createElement('div');
  row2.className = 'btn-row';
  const travBtn = makeBtn('纯转动演示', 'btn-primary');
  const demoBtn = makeBtn('开火+转动综合演示', 'btn-primary btn-demo');
  row2.append(travBtn, demoBtn);

  const segRow = document.createElement('div');
  segRow.className = 'seg-row';
  const segLabel = document.createElement('span');
  segLabel.className = 'seg-label';
  segLabel.textContent = '转向控制';
  const modeMouseBtn = makeBtn('鼠标瞄准', 'seg-btn is-active');
  modeMouseBtn.className = 'seg-btn is-active';
  const modeManualBtn = makeBtn('手动转向滑块', 'seg-btn');
  modeManualBtn.className = 'seg-btn';
  segRow.append(segLabel, modeMouseBtn, modeManualBtn);

  controls.append(row1, row2, segRow);

  const sliderRows = document.createElement('div');
  sliderRows.className = 'slider-rows';

  const pRow = document.createElement('div');
  pRow.className = 'slider-row';
  pRow.innerHTML = `<span>方向机功率</span>`;
  const powerSlider = document.createElement('input');
  powerSlider.type = 'range';
  powerSlider.className = 'slider';
  powerSlider.min = '0.2';
  powerSlider.max = '1.2';
  powerSlider.step = '0.05';
  powerSlider.value = String(powerPU);
  const powerVal = document.createElement('span');
  powerVal.className = 'slider-val';
  powerVal.textContent = `${powerPU.toFixed(2)} PU`;
  pRow.append(powerSlider, powerVal);

  const oRow = document.createElement('div');
  oRow.className = 'slider-row';
  oRow.innerHTML = `<span>手动目标转速</span>`;
  const omegaSlider = document.createElement('input');
  omegaSlider.type = 'range';
  omegaSlider.className = 'slider';
  omegaSlider.min = '-1';
  omegaSlider.max = '1';
  omegaSlider.step = '0.01';
  omegaSlider.value = '0.65';
  omegaSlider.disabled = true;
  const omegaVal = document.createElement('span');
  omegaVal.className = 'slider-val';
  omegaVal.textContent = '65%';
  oRow.append(omegaSlider, omegaVal);

  sliderRows.append(pRow, oRow);

  const specBox = document.createElement('div');
  specBox.className = 'spec-box';
  const fireRateText = weapon.magazineSize > 1 ? `${(1 / weapon.fireInterval).toFixed(0)} 发/s（间隔 ${weapon.fireInterval}s）` : `间隔 ${weapon.fireInterval}s`;
  specBox.innerHTML = `
    <div><strong>武器物理：</strong>自重 ${weapon.mass}t · 身管惯量系数 ${weapon.inertiaFactor} · 后坐冲量 ${weapon.recoilImpulse} · ${fireRateText} · 弹匣 ${weapon.magazineSize} 发 · 装填 ${weapon.reloadTime}s（周期 ${weaponCycleDuration(weapon).toFixed(2)}s）</div>
    <div style="margin-top:4px;"><strong>炮塔挂载：</strong>总重 ${turretSpec.mass}t · 当前功率最大角速度 <span class="tur-omega">${evalTur.maxSpeedDeg.toFixed(0)}</span> °/s</div>
  `;
  const specOmegaTextEl = specBox.querySelector<HTMLElement>('.tur-omega')!;

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  foot.innerHTML = `<span>BAKED: ${id}-*.wav</span><span>TURRET + WEAPON AUDIO</span>`;

  const ui: WeaponCardUI = {
    root: card,
    id,
    weapon,
    accent,
    turretSpec,
    powerPU,
    evalTur,
    canvas,
    ctx,
    pill,
    pillText,
    ammoBox,
    ammoVal: mAmmo.val,
    ammoFill: mAmmo.fill,
    rpmVal: mRpm.val,
    rpmFill: mRpm.fill,
    loadVal: mLoad.val,
    loadFill: mLoad.fill,
    singleBtn,
    holdBtn,
    reloadBtn,
    travBtn,
    demoBtn,
    modeMouseBtn,
    modeManualBtn,
    powerSlider,
    powerVal,
    omegaSlider,
    omegaVal,
    specOmegaText: specOmegaTextEl,
    holdLatch: false,
    mouseDown: false,
    mouseInside: false,
    mouseX: W - 60,
    mouseY: TY - 40,
    aimMode: 'mouse',
    manualOmega: Number(omegaSlider.value),
    fallbackAngle: 0,
    displayAngle: 0,
    demo: null,
    lastShotsSeen: 0,
    feedback: createFireFeedbackController(id),
    shells: [],
    impacts: [],
    tipFlashText: '',
    tipFlashUntil: 0,
  };

  /* 事件绑定 */
  singleBtn.addEventListener('click', () => {
    void (async () => {
      stopCardDemo(ui);
      await unlockBoth();
      syncTrigger(ui);
      weaponPlayer.fireOnce(id);
    })();
  });

  holdBtn.addEventListener('click', () => {
    void (async () => {
      stopCardDemo(ui);
      await unlockBoth();
      ui.holdLatch = !ui.holdLatch;
      syncTrigger(ui);
    })();
  });

  reloadBtn.addEventListener('click', () => {
    void (async () => {
      await unlockBoth();
      const ok = weaponPlayer.startReload(id);
      if (!ok) {
        ui.tipFlashText = '装填未触发（弹匣已满或正在装填）';
        ui.tipFlashUntil = performance.now() + 1200;
      }
    })();
  });

  travBtn.addEventListener('click', () => {
    void (async () => {
      if (ui.demo?.kind === 'traverse') {
        stopCardDemo(ui);
        return;
      }
      await unlockBoth();
      stopAllDemosExcept(ui);
      stopSequence();
      ui.holdLatch = false;
      ui.mouseDown = false;
      syncTrigger(ui);
      ui.demo = { kind: 'traverse', startPerf: performance.now(), duration: 5.8 };
      syncButtons(ui);
    })();
  });

  demoBtn.addEventListener('click', () => {
    void (async () => {
      if (ui.demo?.kind === 'combat') {
        stopCardDemo(ui);
        stopSequence();
        return;
      }
      await unlockBoth();
      stopAllDemosExcept(ui);
      stopSequence();
      startCombatDemo(ui);
    })();
  });

  modeMouseBtn.addEventListener('click', () => {
    ui.aimMode = 'mouse';
    modeMouseBtn.className = 'seg-btn is-active';
    modeManualBtn.className = 'seg-btn';
    omegaSlider.disabled = true;
  });

  modeManualBtn.addEventListener('click', () => {
    void (async () => {
      await unlockBoth();
      stopCardDemo(ui);
      ui.aimMode = 'manual';
      modeManualBtn.className = 'seg-btn is-active';
      modeMouseBtn.className = 'seg-btn';
      omegaSlider.disabled = false;
      turretPlayer.upsertVoice(id, ui.turretSpec, ui.powerPU);
    })();
  });

  powerSlider.addEventListener('input', () => {
    ui.powerPU = Number(powerSlider.value);
    powerVal.textContent = `${ui.powerPU.toFixed(2)} PU`;
    ui.evalTur = evaluateTurret(ui.powerPU, ui.turretSpec);
    ui.specOmegaText.textContent = ui.evalTur.maxSpeedDeg.toFixed(0);
    turretPlayer.upsertVoice(id, ui.turretSpec, ui.powerPU);
  });

  omegaSlider.addEventListener('input', () => {
    ui.manualOmega = Number(omegaSlider.value);
    omegaVal.textContent = `${Math.round(ui.manualOmega * 100)}%`;
  });

  sliderRows.addEventListener('pointerdown', () => {
    void unlockBoth();
  });

  canvas.addEventListener('pointermove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    ui.mouseX = ((ev.clientX - rect.left) / rect.width) * W;
    ui.mouseY = ((ev.clientY - rect.top) / rect.height) * H;
    ui.mouseInside = true;
    if (ui.aimMode !== 'mouse') {
      // 鼠标移入时若不在手动模式锁定，可点选鼠标瞄准按钮切换；保持当前模式
    } else if (ui.demo) {
      // 演示中移动鼠标不强制打断，只有点击或按钮才接管（避免误触）
    }
  });

  canvas.addEventListener('pointerleave', () => {
    ui.mouseInside = false;
    ui.mouseDown = false;
    syncTrigger(ui);
  });

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (ui.demo) stopCardDemo(ui);
    void (async () => {
      await unlockBoth();
      turretPlayer.upsertVoice(id, ui.turretSpec, ui.powerPU);
      const rect = canvas.getBoundingClientRect();
      ui.mouseX = ((ev.clientX - rect.left) / rect.width) * W;
      ui.mouseY = ((ev.clientY - rect.top) / rect.height) * H;
      ui.mouseInside = true;
      ui.mouseDown = true;
      syncTrigger(ui);
    })();
  });

  card.append(head, role, stage, meters, controls, sliderRows, specBox, foot);
  return ui;
}

function syncTrigger(ui: WeaponCardUI): void {
  const want = (ui.mouseDown || ui.holdLatch) && ui.demo === null;
  weaponPlayer.setTriggerHeld(ui.id, want);
}

function syncButtons(ui: WeaponCardUI): void {
  ui.holdBtn.classList.toggle('is-on', ui.holdLatch);
  ui.travBtn.classList.toggle('btn-demo', ui.demo?.kind === 'traverse');
  ui.travBtn.classList.toggle('is-playing', ui.demo?.kind === 'traverse');
  ui.travBtn.textContent = ui.demo?.kind === 'traverse' ? '⏹ 停止纯转动演示' : '纯转动演示';
  ui.demoBtn.classList.toggle('is-playing', ui.demo?.kind === 'combat');
  ui.demoBtn.textContent = ui.demo?.kind === 'combat' ? '⏹ 停止综合演示' : '开火+转动综合演示';
}

function stopCardDemo(ui: WeaponCardUI): void {
  ui.demo = null;
  weaponPlayer.setTriggerHeld(ui.id, false);
  syncButtons(ui);
}

function stopAllDemosExcept(keep: WeaponCardUI): void {
  for (const c of cards) {
    if (c !== keep && c.demo) stopCardDemo(c);
  }
}

/* ───────────── 全局依次试听队列 ───────────── */

const seq = { active: false, index: 0, nextPerf: 0 };
const allDemoBtn = document.getElementById('all-demo-btn') as HTMLButtonElement;

function stopSequence(): void {
  seq.active = false;
  allDemoBtn.classList.remove('btn-danger');
  allDemoBtn.textContent = '▶ 依次试听四武器综合演示';
}

function startCombatDemo(ui: WeaponCardUI): void {
  turretPlayer.upsertVoice(ui.id, ui.turretSpec, ui.powerPU);
  ui.holdLatch = false;
  ui.mouseDown = false;
  ui.demo = { kind: 'combat', startPerf: performance.now(), duration: getCombatDuration(ui.weapon) };
  syncTrigger(ui);
  syncButtons(ui);
}

allDemoBtn.addEventListener('click', () => {
  if (seq.active) {
    stopSequence();
    for (const c of cards) stopCardDemo(c);
    weaponPlayer.stopAll(false);
    turretPlayer.stopAll(false);
  } else {
    for (const c of cards) {
      stopCardDemo(c);
      c.holdLatch = false;
      c.mouseDown = false;
      weaponPlayer.setTriggerHeld(c.id, false);
      syncButtons(c);
    }
    void (async () => {
      await unlockBoth();
      seq.active = true;
      seq.index = 0;
      seq.nextPerf = performance.now() + 100;
      allDemoBtn.classList.add('btn-danger');
      allDemoBtn.textContent = '⏹ 停止连播';
    })();
  }
});

const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
const volumeVal = document.getElementById('volume-val') as HTMLElement;
volumeSlider.addEventListener('input', () => {
  const v = Number(volumeSlider.value);
  weaponPlayer.setMasterVolume(v);
  turretPlayer.setMasterVolume(v);
  volumeVal.textContent = `${Math.round(v * 100)}%`;
});

document.getElementById('stop-all-btn')!.addEventListener('click', () => {
  stopSequence();
  weaponPlayer.stopAll(true);
  turretPlayer.stopAll(true);
  for (const ui of cards) {
    ui.demo = null;
    ui.holdLatch = false;
    ui.mouseDown = false;
    ui.shells = [];
    ui.impacts = [];
    ui.feedback.reset();
    ui.lastShotsSeen = 0;
    syncButtons(ui);
  }
});

window.addEventListener('pointerup', (ev) => {
  if (ev.button !== 0) return;
  for (const ui of cards) {
    if (ui.mouseDown) {
      ui.mouseDown = false;
      syncTrigger(ui);
    }
  }
});

/* ───────────── 纯转动演示的目标角轨迹 ───────────── */

function traverseDemoAim(t: number): { angle: number; label: string } {
  // 平滑方位切换：右 1.6 rad → 保持 → 左 -2.2 rad（大角度掉头）→ 右前 0.6 rad → 0
  const keys = [
    { t: 0, a: 0 },
    { t: 0.25, a: 0 },
    { t: 1.35, a: 1.6 },
    { t: 2.0, a: 1.6 },
    { t: 3.35, a: -2.2 },
    { t: 4.0, a: -2.2 },
    { t: 4.95, a: 0.5 },
    { t: 5.8, a: 0.5 },
  ];
  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (t >= k0.t && t <= k1.t) {
      const u = (t - k0.t) / Math.max(0.01, k1.t - k0.t);
      const s = u * u * (3 - 2 * u);
      return { angle: k0.a + (k1.a - k0.a) * s, label: Math.abs(k1.a - k0.a) < 0.01 ? '方向机保持 / 惯性停稳' : k1.a > k0.a ? '向右转位加速' : '向左转位加速' };
    }
  }
  return { angle: 0.5, label: '方向机停稳' };
}

/* ───────────── 构建卡片并启动主循环 ───────────── */

for (const [index, id] of WEAPON_ORDER.entries()) {
  const ui = buildCard(id, index);
  cards.push(ui);
  grid.append(ui.root);
}

let lastPerf = performance.now();

function tick(nowPerf: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (nowPerf - lastPerf) / 1000));
  lastPerf = nowPerf;

  // 连播调度
  if (seq.active) {
    const anyDemo = cards.some((c) => c.demo !== null);
    if (!anyDemo && nowPerf >= seq.nextPerf) {
      if (seq.index < cards.length) {
        const nextUi = cards[seq.index];
        seq.index++;
        startCombatDemo(nextUi);
        seq.nextPerf = nowPerf + (nextUi.demo?.duration ?? 6) * 1000 + 750;
      } else {
        stopSequence();
      }
    }
  }

  for (const ui of cards) {
    // 确保音频已解锁后声音实例存在
    if (weaponPlayer.isRunning && turretPlayer.isRunning) {
      turretPlayer.upsertVoice(ui.id, ui.turretSpec, ui.powerPU);
    }

    let targetOmega = 0;
    let liveLabel = '就绪 · 移动鼠标试瞄准';
    let isLive = false;

    if (ui.demo) {
      const t = (nowPerf - ui.demo.startPerf) / 1000;
      const teleBefore = turretPlayer.getTelemetry(ui.id);
      const currentAngle = teleBefore ? teleBefore.angle : ui.fallbackAngle;

      if (ui.demo.kind === 'combat') {
        const st = getCombatSceneState(ui.weapon, t);
        const maxSpeed = ui.evalTur.maxSpeed;
        const maxAcc = turretMaxTurnAcceleration(ui.powerPU, ui.turretSpec);
        targetOmega = computeTraverseTargetOmega(currentAngle, st.aimAngle, maxSpeed, maxAcc);
        liveLabel = st.label;
        weaponPlayer.setTriggerHeld(ui.id, st.triggerHeld);
      } else {
        const tr = traverseDemoAim(t);
        const maxSpeed = ui.evalTur.maxSpeed;
        const maxAcc = turretMaxTurnAcceleration(ui.powerPU, ui.turretSpec);
        targetOmega = computeTraverseTargetOmega(currentAngle, tr.angle, maxSpeed, maxAcc);
        liveLabel = `纯转动：${tr.label}`;
      }
      isLive = true;
      if (t >= ui.demo.duration) {
        stopCardDemo(ui);
        liveLabel = '演示结束';
      }
    } else if (ui.aimMode === 'manual') {
      targetOmega = ui.manualOmega * ui.evalTur.maxSpeed;
      isLive = Math.abs(targetOmega) > 0.01 || Math.abs(turretPlayer.getTelemetry(ui.id)?.omega ?? 0) > 0.05;
      liveLabel = isLive ? `手动定速转向 ${Math.round(ui.manualOmega * 100)}%` : '手动模式 · 待转速';
    } else if (ui.mouseInside || ui.mouseDown) {
      const teleBefore = turretPlayer.getTelemetry(ui.id);
      const currentAngle = teleBefore ? teleBefore.angle : ui.fallbackAngle;
      const aimAngle = Math.atan2(ui.mouseY - TY, ui.mouseX - TX);
      const maxAcc = turretMaxTurnAcceleration(ui.powerPU, ui.turretSpec);
      targetOmega = computeTraverseTargetOmega(currentAngle, aimAngle, ui.evalTur.maxSpeed, maxAcc);
      const absErr = Math.abs(wrapAngle(aimAngle - currentAngle));
      isLive = Math.abs(targetOmega) > 0.01 || ui.mouseDown;
      liveLabel = absErr > 0.06 ? '方向机追踪目标中' : ui.mouseDown ? '射击压制' : '已对准目标（微调）';
    } else if (ui.holdLatch) {
      isLive = true;
      liveLabel = '自动射击中';
    }

    turretPlayer.setTargetOmega(ui.id, targetOmega);

    // 读取合成器实际物理角速度/角度（声音与画面完全一致）
    const turTel = turretPlayer.getTelemetry(ui.id);
    const angle = turTel ? turTel.angle : ui.fallbackAngle;
    const omegaDeg = turTel ? turTel.omegaDeg : 0;
    const maxOmegaDeg = ui.evalTur.maxSpeedDeg;
    ui.fallbackAngle = angle;
    ui.displayAngle = angle;

    // 武器状态与射击事件检测 → 驱动开炮机械反馈（后坐、供弹轮、炮闩、炮口焰、抛壳）与直线弹道弹丸
    const fireTel = weaponPlayer.getTelemetry(ui.id);
    const magSize = fireTel ? fireTel.magazineSize : ui.weapon.magazineSize;
    const ammo = fireTel ? fireTel.ammo : magSize;
    const shotsFired = fireTel ? fireTel.shotsFired : 0;
    const isReloading = fireTel ? fireTel.isReloading : false;
    const reloadRem = fireTel ? fireTel.reloadRemaining : 0;

    if (shotsFired > ui.lastShotsSeen) {
      const delta = shotsFired - ui.lastShotsSeen;
      if (delta <= 12) {
        for (let s = 0; s < delta; s++) spawnShell(ui, angle, 0);
      }
      const feedbackCount = Math.min(delta, 12);
      for (let s = 0; s < feedbackCount; s++) ui.feedback.onShot();
      ui.lastShotsSeen = shotsFired;
    }

    // 与合成器实际装填进度同步，再推进一帧机械反馈状态
    const reloadProgress =
      isReloading && fireTel ? 1 - reloadRem / Math.max(0.01, fireTel.reloadTime) : 1;
    ui.feedback.setReloadState({
      active: isReloading,
      progress: Math.max(0, Math.min(1, reloadProgress)),
    });
    const fireState = ui.feedback.update(dt);

    // 推进直线弹丸：匀速直线飞行，撞墙即消散，不反射（严格遵守直线弹道规则）
    const pad = 8;
    for (const sh of ui.shells) {
      const stepX = sh.vx * dt;
      const stepY = sh.vy * dt;
      const nextX = sh.x + stepX;
      const nextY = sh.y + stepY;
      sh.age += dt;
      sh.dist += Math.hypot(stepX, stepY);

      if (nextX < pad || nextX > W - pad || nextY < pad || nextY > H - pad) {
        // 撞墙即被阻挡销毁，弹丸消失并留下极短墙面撞击尘点
        ui.impacts.push({
          x: Math.max(pad, Math.min(W - pad, nextX)),
          y: Math.max(pad, Math.min(H - pad, nextY)),
          life: 1,
        });
        sh.age = sh.maxAge + 1;
      } else {
        sh.x = nextX;
        sh.y = nextY;
      }
    }
    ui.shells = ui.shells.filter((sh) => sh.age <= sh.maxAge && sh.dist <= sh.maxDist);
    for (const imp of ui.impacts) imp.life -= dt * 5;
    ui.impacts = ui.impacts.filter((imp) => imp.life > 0);

    // UI 文本与进度条
    const now = nowPerf;
    if (ui.tipFlashUntil > now) {
      ui.pillText.textContent = ui.tipFlashText;
    } else if (isReloading) {
      ui.pillText.textContent = `装填中 · 剩余 ${reloadRem.toFixed(2)}s`;
      isLive = true;
    } else if (ui.demo) {
      // 保留 demo 阶段标签（装填时上面已覆盖）
      ui.pillText.textContent = ui.pillText.textContent;
    } else {
      ui.pillText.textContent = liveLabel;
    }
    // demo 标签在非装填时刷新
    if (ui.demo && !isReloading && ui.tipFlashUntil <= now) {
      ui.pillText.textContent = liveLabel;
    }

    ui.pill.classList.toggle('is-live', isLive || fireState.muzzleFlash > 0.1);
    ui.ammoBox.textContent = isReloading ? `装填 ${Math.max(0, reloadRem).toFixed(1)}s` : `${ammo} / ${magSize}`;

    if (isReloading && fireTel) {
      const p = 1 - reloadRem / Math.max(0.01, fireTel.reloadTime);
      ui.ammoFill.style.width = `${Math.max(0, Math.min(100, p * 100)).toFixed(1)}%`;
      ui.ammoFill.classList.add('reload');
      ui.ammoVal.textContent = `${Math.round(p * 100)}%`;
    } else {
      ui.ammoFill.style.width = `${(ammo / magSize) * 100}%`;
      ui.ammoFill.classList.remove('reload');
      ui.ammoVal.textContent = `${ammo}/${magSize}`;
    }
    ui.rpmFill.style.width = `${Math.min(100, (Math.abs(omegaDeg) / Math.max(1, maxOmegaDeg)) * 100).toFixed(1)}%`;
    ui.rpmVal.textContent = `${Math.abs(omegaDeg).toFixed(0)}°/s`;
    const load01 = turTel ? turTel.load01 : 0;
    ui.loadFill.style.width = `${Math.min(100, load01 * 100).toFixed(1)}%`;
    ui.loadVal.textContent = `${Math.round(load01 * 100)}%`;

    drawArena(ui, angle, fireState);
  }

  requestAnimationFrame(tick);
}

const WEAPON_DRAW_SCALE = 1.08;

function muzzleOnStage(ui: WeaponCardUI, angle: number, recoil: number): { x: number; y: number } {
  const rec01 = Math.min(1, Math.max(0, recoil));
  const mp = weaponMuzzlePoint(WEAPON_MODELS[ui.id], rec01);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: TX + (mp.x * c - mp.y * s) * WEAPON_DRAW_SCALE,
    y: TY + (mp.x * s + mp.y * c) * WEAPON_DRAW_SCALE,
  };
}

function spawnShell(ui: WeaponCardUI, angle: number, recoil: number): void {
  const mp = muzzleOnStage(ui, angle, recoil);
  const spread = ((Math.random() - 0.5) * 2 * ui.weapon.spreadDeg * Math.PI) / 180;
  const a = angle + spread;
  const speedPx = ui.weapon.muzzleVelocity * PX_PER_CELL;
  ui.shells.push({
    x: mp.x,
    y: mp.y,
    vx: Math.cos(a) * speedPx,
    vy: Math.sin(a) * speedPx,
    age: 0,
    maxAge: ui.weapon.maxFlightTime,
    maxDist: ui.weapon.maxFlightTime * speedPx,
    dist: 0,
  });
}

function drawArena(ui: WeaponCardUI, angle: number, fireState: WeaponFireVisualState): void {
  const { ctx, canvas } = ui;
  const dpr = window.devicePixelRatio || 1;
  const tw = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const th = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw;
    canvas.height = th;
  }
  ctx.setTransform(tw / W, 0, 0, th / H, 0, 0);

  ctx.fillStyle = '#0a1324';
  ctx.fillRect(0, 0, W, H);

  // 网格与场地边界（墙）
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 16; x < W; x += 24) {
    ctx.moveTo(x, 6);
    ctx.lineTo(x, H - 6);
  }
  for (let y = 16; y < H; y += 24) {
    ctx.moveTo(6, y);
    ctx.lineTo(W - 6, y);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 8, W - 16, H - 16);

  // 射程参考圈（有效射程，直观对应武器 effectiveRange）
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.09)';
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.arc(TX, TY, ui.weapon.effectiveRange * PX_PER_CELL * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // 鼠标准星与期望方向虚线
  if (ui.mouseInside && ui.aimMode === 'mouse' && !ui.demo) {
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(ui.mouseX, ui.mouseY, 7, 0, Math.PI * 2);
    ctx.moveTo(ui.mouseX - 11, ui.mouseY);
    ctx.lineTo(ui.mouseX + 11, ui.mouseY);
    ctx.moveTo(ui.mouseX, ui.mouseY - 11);
    ctx.lineTo(ui.mouseX, ui.mouseY + 11);
    ctx.stroke();
  }

  // 直线弹道弹丸（细长亮芯 + 短尾迹）
  for (const sh of ui.shells) {
    const sp = Math.hypot(sh.vx, sh.vy) || 1;
    const tail = Math.min(18, 8 + sh.dist * 0.02);
    const tx = sh.x - (sh.vx / sp) * tail;
    const ty = sh.y - (sh.vy / sp) * tail;
    ctx.strokeStyle = ui.accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(sh.x, sh.y);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(sh.x, sh.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // 墙面阻挡消散点（不弹回）
  for (const imp of ui.impacts) {
    ctx.strokeStyle = `rgba(226, 232, 240, ${(imp.life * 0.6).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(imp.x, imp.y, 3 + (1 - imp.life) * 8, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 底座圈（固定外圈 + 座圈齿纹）
  ctx.fillStyle = '#101c31';
  ctx.strokeStyle = '#2c405f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(TX, TY, 39, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.moveTo(TX + Math.cos(a) * 35, TY + Math.sin(a) * 35);
    ctx.lineTo(TX + Math.cos(a) * 39, TY + Math.sin(a) * 39);
  }
  ctx.stroke();

  // 武器贴图 + 开炮机械反馈叠加层（后坐、供弹轮/转轮/链轮、炮闩开膛与膛内装填、身管热光、炮口焰、抛壳）
  paintWeaponFire(ctx, ui.id, fireState, {
    centerX: TX,
    centerY: TY,
    scale: WEAPON_DRAW_SCALE,
    rotation: angle,
    shadow: false,
  });

  // 中心轴心点
  ctx.fillStyle = '#0b1424';
  ctx.beginPath();
  ctx.arc(TX, TY, 3, 0, Math.PI * 2);
  ctx.fill();
}

requestAnimationFrame(tick);
