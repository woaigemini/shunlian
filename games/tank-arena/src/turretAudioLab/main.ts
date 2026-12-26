import './lab.css';
import {
  TURRET_PRESETS,
  TurretAudioPlayer,
  evaluateTurret,
  loaderKindForCapacity,
  resolveTurretSpec,
  turretMaxTurnAcceleration,
  type TurretLoaderKind,
  type TurretSpecifics,
  type TurretTraverseEvaluation,
} from '../turret/index';
import {
  TURRET_TRAVERSE_CYCLE_DURATION,
  computeTraverseTargetOmega,
  getTurretDemoDuration,
  getTurretDemoState,
  getTurretTraverseCycleLabel,
  getTurretTraverseCycleOmega,
  wrapAngle,
} from './demoScene';

const turretPlayer = new TurretAudioPlayer();

const TURRET_ORDER = ['light-ap', 'standard-mb', 'long-barrel', 'heavy-siege'] as const;
type TurretPresetId = (typeof TURRET_ORDER)[number];

/** 与武器声音实验室、烘焙 manifest 相同的参考方向机功率 */
const REF_POWER_PU = 0.6;

const ACCENTS: Record<TurretPresetId, string> = {
  'light-ap': '#A3E635',
  'standard-mb': '#60A5FA',
  'long-barrel': '#38BDF8',
  'heavy-siege': '#F97316',
};

const ROLE_TEXT: Record<TurretPresetId, string> = {
  'light-ap': '轻量座圈 + 高效方向机：惯量小、转动轻快，电机音高更高',
  'standard-mb': '通用基准炮塔：质量与惯量均衡，方向机与装弹机声学基准',
  'long-barrel': '前置重心长身管：惯量系数 1.25，需较高方向机功率才转得动',
  'heavy-siege': '14t 专用重座圈：转动沉稳缓慢，0.6 PU 低于起动阈值，可拉高方向机功率试听',
};

const LOADER_LABEL: Record<TurretLoaderKind, string> = {
  single: '单发装填',
  magazine: '弹匣/自动装弹机',
  belt: '弹链供弹',
};

const LOADER_SHORT: Record<TurretLoaderKind, string> = {
  single: '单发装填',
  magazine: '弹匣装填',
  belt: '弹链供弹',
};

const LOADER_NOTE: Record<TurretLoaderKind, string> = {
  single: '开闩解锁 → 炮闩开启到位 → 重弹推入入膛 → 炮闩闭锁',
  magazine: '弹匣卡扣释放 → 空匣卸出 → 新匣推入 → 装弹机多次推弹 → 入膛闭锁',
  belt: '弹链箱解脱 → 密集链节哗啦输送 → 供弹盖拍合 → 拉柄两段上膛 → 锁闭',
};

const W = 460;
const H = 238;
const TX = W / 2;
const TY = H / 2;

interface DemoState {
  kind: 'cycle' | 'combined';
  startPerf: number;
  duration: number;
}

interface TurretCardUI {
  root: HTMLElement;
  id: TurretPresetId;
  accent: string;
  baseSpec: TurretSpecifics;
  spec: TurretSpecifics;
  powerPU: number;
  reloadTime: number;
  magazineSize: number;
  evalTur: TurretTraverseEvaluation;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  pill: HTMLElement;
  pillText: HTMLElement;
  ammoBox: HTMLElement;
  omegaVal: HTMLElement;
  omegaFill: HTMLElement;
  loadVal: HTMLElement;
  loadFill: HTMLElement;
  reloadVal: HTMLElement;
  reloadFill: HTMLElement;
  reloadBtn: HTMLButtonElement;
  cycleBtn: HTMLButtonElement;
  demoBtn: HTMLButtonElement;
  modeMouseBtn: HTMLButtonElement;
  modeManualBtn: HTMLButtonElement;
  powerSlider: HTMLInputElement;
  powerVal: HTMLElement;
  reloadTimeSlider: HTMLInputElement;
  reloadTimeVal: HTMLElement;
  magSlider: HTMLInputElement;
  magVal: HTMLElement;
  omegaSlider: HTMLInputElement;
  omegaSliderVal: HTMLElement;
  specMaxSpeed: HTMLElement;
  specInertia: HTMLElement;
  specLoader: HTMLElement;
  voiceReady: boolean;
  demo: DemoState | null;
  mouseInside: boolean;
  mouseX: number;
  mouseY: number;
  aimMode: 'mouse' | 'manual';
  manualOmega: number;
  fallbackAngle: number;
  tipFlashText: string;
  tipFlashUntil: number;
}

const grid = document.getElementById('turret-grid');
if (!grid) throw new Error('找不到 #turret-grid');

function makeBtn(label: string, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`.trim();
  b.textContent = label;
  return b;
}

const cards: TurretCardUI[] = [];

function loaderKindOf(ui: Pick<TurretCardUI, 'magazineSize'>): TurretLoaderKind {
  return loaderKindForCapacity(ui.magazineSize);
}

function refreshSpecBox(ui: TurretCardUI): void {
  const kind = loaderKindOf(ui);
  ui.specMaxSpeed.textContent = ui.evalTur.maxSpeedDeg.toFixed(1);
  ui.specInertia.textContent = ui.evalTur.inertia.toFixed(2);
  ui.specLoader.textContent = `${LOADER_LABEL[kind]}（容量 ${ui.magazineSize} 发 · 换弹 ${ui.reloadTime.toFixed(1)}s）— ${LOADER_NOTE[kind]}`;
  ui.ammoBox.textContent = `${LOADER_SHORT[kind]} · ${ui.magazineSize} 发`;
}

function ensureVoice(ui: TurretCardUI): void {
  turretPlayer.upsertVoice(ui.id, ui.spec, ui.powerPU);
  ui.voiceReady = true;
}

function updateVoice(ui: TurretCardUI): void {
  if (turretPlayer.isRunning && ui.voiceReady) {
    turretPlayer.upsertVoice(ui.id, ui.spec, ui.powerPU);
  }
}

function buildCard(id: TurretPresetId, index: number): TurretCardUI {
  const preset = TURRET_PRESETS[id];
  // 沿用炮塔预设自身解析出的原始火力参数（不覆写默认换弹时长/弹匣容量）
  const resolved = resolveTurretSpec(preset);
  const accent = ACCENTS[id];
  const spec: TurretSpecifics = {
    ...preset,
    fireInterval: resolved.fireInterval,
    reloadTime: resolved.reloadTime,
    magazineSize: resolved.magazineSize,
    spreadDeg: resolved.spreadDeg,
  };
  const evalTur = evaluateTurret(REF_POWER_PU, spec);

  const card = document.createElement('article');
  card.className = 'card';
  card.style.setProperty('--accent', accent);
  card.dataset.turret = id;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `
    <div class="card-title-wrap">
      <span class="card-sub">0${index + 1}</span>
      <h3 class="card-title">${preset.name}</h3>
    </div>
    <span class="accent-chip"><i></i>总重 ${preset.mass}t · 惯量系数 ${preset.inertiaFactor ?? 1}</span>
  `;

  const role = document.createElement('div');
  role.className = 'role-line';
  role.textContent = ROLE_TEXT[id];

  const stage = document.createElement('div');
  stage.className = 'stage';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');

  const pill = document.createElement('span');
  pill.className = 'stage-pill';
  pill.innerHTML = '<i></i><span class="pt">就绪 · 点击解锁声音后移入沙盘瞄准</span>';
  const pillText = pill.querySelector<HTMLElement>('.pt')!;

  const ammoBox = document.createElement('span');
  ammoBox.className = 'stage-ammo';

  const tip = document.createElement('div');
  tip.className = 'stage-tip';
  tip.textContent = '鼠标移入瞄准（方向机物理跟踪）· 点「手动换弹」听供弹机构换弹声';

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
  const mOmega = mkMeter('炮塔角速度');
  const mLoad = mkMeter('方向机负载');
  const mReload = mkMeter('换弹进度');
  mReload.fill.classList.add('reload');

  const controls = document.createElement('div');
  controls.className = 'controls';
  const row1 = document.createElement('div');
  row1.className = 'btn-row';
  const reloadBtn = makeBtn('手动换弹');
  const cycleBtn = makeBtn('纯转动演示');
  row1.append(reloadBtn, cycleBtn);

  const row2 = document.createElement('div');
  row2.className = 'btn-row';
  const demoBtn = makeBtn('换弹+转动综合演示', 'btn-primary btn-demo');
  row2.append(demoBtn);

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
  pRow.innerHTML = '<span>方向机功率</span>';
  const powerSlider = document.createElement('input');
  powerSlider.type = 'range';
  powerSlider.className = 'slider';
  powerSlider.min = '0.2';
  powerSlider.max = '1.2';
  powerSlider.step = '0.05';
  powerSlider.value = String(REF_POWER_PU);
  const powerVal = document.createElement('span');
  powerVal.className = 'slider-val';
  powerVal.textContent = `${REF_POWER_PU.toFixed(2)} PU`;
  pRow.append(powerSlider, powerVal);

  const rRow = document.createElement('div');
  rRow.className = 'slider-row';
  rRow.innerHTML = '<span>换弹时长</span>';
  const reloadTimeSlider = document.createElement('input');
  reloadTimeSlider.type = 'range';
  reloadTimeSlider.className = 'slider';
  reloadTimeSlider.min = '0.4';
  reloadTimeSlider.max = '4';
  reloadTimeSlider.step = '0.1';
  reloadTimeSlider.value = String(resolved.reloadTime);
  const reloadTimeVal = document.createElement('span');
  reloadTimeVal.className = 'slider-val';
  reloadTimeVal.textContent = `${resolved.reloadTime.toFixed(1)}s`;
  rRow.append(reloadTimeSlider, reloadTimeVal);

  const mRow = document.createElement('div');
  mRow.className = 'slider-row';
  mRow.innerHTML = '<span>弹药容量</span>';
  const magSlider = document.createElement('input');
  magSlider.type = 'range';
  magSlider.className = 'slider';
  magSlider.min = '1';
  magSlider.max = '80';
  magSlider.step = '1';
  magSlider.value = String(resolved.magazineSize);
  const magVal = document.createElement('span');
  magVal.className = 'slider-val';
  magVal.textContent = `${resolved.magazineSize} 发`;
  mRow.append(magSlider, magVal);

  const oRow = document.createElement('div');
  oRow.className = 'slider-row';
  oRow.innerHTML = '<span>手动目标转速</span>';
  const omegaSlider = document.createElement('input');
  omegaSlider.type = 'range';
  omegaSlider.className = 'slider';
  omegaSlider.min = '-1';
  omegaSlider.max = '1';
  omegaSlider.step = '0.01';
  omegaSlider.value = '0.65';
  omegaSlider.disabled = true;
  const omegaSliderVal = document.createElement('span');
  omegaSliderVal.className = 'slider-val';
  omegaSliderVal.textContent = '65%';
  oRow.append(omegaSlider, omegaSliderVal);

  sliderRows.append(pRow, rRow, mRow, oRow);

  const specBox = document.createElement('div');
  specBox.className = 'spec-box';
  specBox.innerHTML = `
    <div><strong>炮塔特异性：</strong>总重 ${preset.mass}t · 惯量系数 ${preset.inertiaFactor ?? 1} · 传动效率 ${preset.traverseEfficiency ?? 1} · 功率倍率 ${preset.traverseFactor ?? 1} · 座圈 ${preset.mountType ?? 'universal'}</div>
    <div style="margin-top:4px;"><strong>方向机：</strong>当前功率下最大角速度 <span class="tur-omega"></span> °/s · 等效惯量 <span class="tur-inertia"></span></div>
    <div style="margin-top:4px;"><strong>供弹机构：</strong><span class="tur-loader"></span></div>
  `;
  const specMaxSpeed = specBox.querySelector<HTMLElement>('.tur-omega')!;
  const specInertia = specBox.querySelector<HTMLElement>('.tur-inertia')!;
  const specLoader = specBox.querySelector<HTMLElement>('.tur-loader')!;

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  foot.innerHTML = `<span>BAKED: single / magazine / belt-reload.wav</span><span>TURRET TRAVERSE + RELOAD AUDIO</span>`;

  const ui: TurretCardUI = {
    root: card,
    id,
    accent,
    baseSpec: preset,
    spec,
    powerPU: REF_POWER_PU,
    reloadTime: resolved.reloadTime,
    magazineSize: resolved.magazineSize,
    evalTur,
    canvas,
    ctx,
    pill,
    pillText,
    ammoBox,
    omegaVal: mOmega.val,
    omegaFill: mOmega.fill,
    loadVal: mLoad.val,
    loadFill: mLoad.fill,
    reloadVal: mReload.val,
    reloadFill: mReload.fill,
    reloadBtn,
    cycleBtn,
    demoBtn,
    modeMouseBtn,
    modeManualBtn,
    powerSlider,
    powerVal,
    reloadTimeSlider,
    reloadTimeVal,
    magSlider,
    magVal,
    omegaSlider,
    omegaSliderVal,
    specMaxSpeed,
    specInertia,
    specLoader,
    voiceReady: false,
    demo: null,
    mouseInside: false,
    mouseX: TX + 120,
    mouseY: TY - 60,
    aimMode: 'mouse',
    manualOmega: Number(omegaSlider.value),
    fallbackAngle: 0,
    tipFlashText: '',
    tipFlashUntil: 0,
  };

  refreshSpecBox(ui);

  /* 事件绑定 */
  reloadBtn.addEventListener('click', () => {
    void (async () => {
      await turretPlayer.unlock();
      ensureVoice(ui);
      if (ui.demo) stopCardDemo(ui);
      const ok = turretPlayer.triggerReload(ui.id, ui.spec);
      if (!ok) {
        ui.tipFlashText = '换弹音效正在播放中（等待本次装填结束）';
        ui.tipFlashUntil = performance.now() + 1200;
      }
    })();
  });

  cycleBtn.addEventListener('click', () => {
    void (async () => {
      if (ui.demo?.kind === 'cycle') {
        stopCardDemo(ui);
        return;
      }
      await turretPlayer.unlock();
      ensureVoice(ui);
      stopAllDemosExcept(ui);
      stopSequence();
      ui.demo = { kind: 'cycle', startPerf: performance.now(), duration: TURRET_TRAVERSE_CYCLE_DURATION };
      syncButtons(ui);
    })();
  });

  demoBtn.addEventListener('click', () => {
    void (async () => {
      if (ui.demo?.kind === 'combined') {
        stopCardDemo(ui);
        stopSequence();
        return;
      }
      await turretPlayer.unlock();
      ensureVoice(ui);
      stopAllDemosExcept(ui);
      stopSequence();
      beginCombinedDemo(ui);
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
      await turretPlayer.unlock();
      ensureVoice(ui);
      stopCardDemo(ui);
      ui.aimMode = 'manual';
      modeManualBtn.className = 'seg-btn is-active';
      modeMouseBtn.className = 'seg-btn';
      omegaSlider.disabled = false;
    })();
  });

  powerSlider.addEventListener('input', () => {
    ui.powerPU = Number(powerSlider.value);
    powerVal.textContent = `${ui.powerPU.toFixed(2)} PU`;
    ui.evalTur = evaluateTurret(ui.powerPU, ui.spec);
    refreshSpecBox(ui);
    updateVoice(ui);
  });

  reloadTimeSlider.addEventListener('input', () => {
    ui.reloadTime = Number(reloadTimeSlider.value);
    reloadTimeVal.textContent = `${ui.reloadTime.toFixed(1)}s`;
    ui.spec = { ...ui.baseSpec, reloadTime: ui.reloadTime, magazineSize: ui.magazineSize };
    refreshSpecBox(ui);
    updateVoice(ui);
  });

  magSlider.addEventListener('input', () => {
    ui.magazineSize = Math.round(Number(magSlider.value));
    magVal.textContent = `${ui.magazineSize} 发`;
    ui.spec = { ...ui.baseSpec, reloadTime: ui.reloadTime, magazineSize: ui.magazineSize };
    refreshSpecBox(ui);
    updateVoice(ui);
  });

  omegaSlider.addEventListener('input', () => {
    ui.manualOmega = Number(omegaSlider.value);
    omegaSliderVal.textContent = `${Math.round(ui.manualOmega * 100)}%`;
  });

  sliderRows.addEventListener('pointerdown', () => {
    void turretPlayer.unlock();
  });

  canvas.addEventListener('pointermove', (ev) => {
    const rect = canvas.getBoundingClientRect();
    ui.mouseX = ((ev.clientX - rect.left) / rect.width) * W;
    ui.mouseY = ((ev.clientY - rect.top) / rect.height) * H;
    ui.mouseInside = true;
  });

  canvas.addEventListener('pointerleave', () => {
    ui.mouseInside = false;
  });

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    if (ui.demo) stopCardDemo(ui);
    void (async () => {
      await turretPlayer.unlock();
      ensureVoice(ui);
      const rect = canvas.getBoundingClientRect();
      ui.mouseX = ((ev.clientX - rect.left) / rect.width) * W;
      ui.mouseY = ((ev.clientY - rect.top) / rect.height) * H;
      ui.mouseInside = true;
    })();
  });

  card.append(head, role, stage, meters, controls, sliderRows, specBox, foot);
  return ui;
}

function syncButtons(ui: TurretCardUI): void {
  ui.cycleBtn.classList.toggle('btn-demo', ui.demo?.kind === 'cycle');
  ui.cycleBtn.classList.toggle('is-playing', ui.demo?.kind === 'cycle');
  ui.cycleBtn.textContent = ui.demo?.kind === 'cycle' ? '⏹ 停止纯转动演示' : '纯转动演示';
  ui.demoBtn.classList.toggle('is-playing', ui.demo?.kind === 'combined');
  ui.demoBtn.textContent = ui.demo?.kind === 'combined' ? '⏹ 停止综合演示' : '换弹+转动综合演示';
}

function stopCardDemo(ui: TurretCardUI): void {
  ui.demo = null;
  turretPlayer.stopReload(ui.id);
  syncButtons(ui);
}

function stopAllDemosExcept(keep: TurretCardUI): void {
  for (const c of cards) {
    if (c !== keep && c.demo) stopCardDemo(c);
  }
}

/* ───────────── 演示与连播 ───────────── */

function beginCombinedDemo(ui: TurretCardUI): void {
  ensureVoice(ui);
  turretPlayer.stopReload(ui.id);
  const ok = turretPlayer.triggerReload(ui.id, ui.spec);
  if (!ok) return;
  ui.demo = { kind: 'combined', startPerf: performance.now(), duration: getTurretDemoDuration(ui.reloadTime) };
  syncButtons(ui);
}

const seq = { active: false, index: 0, nextPerf: 0 };
const allDemoBtn = document.getElementById('all-demo-btn') as HTMLButtonElement;

function stopSequence(): void {
  seq.active = false;
  allDemoBtn.classList.remove('btn-danger');
  allDemoBtn.textContent = '▶ 依次试听四炮塔综合演示';
}

allDemoBtn.addEventListener('click', () => {
  if (seq.active) {
    stopSequence();
    for (const c of cards) stopCardDemo(c);
    turretPlayer.stopAll(false);
  } else {
    for (const c of cards) stopCardDemo(c);
    void (async () => {
      await turretPlayer.unlock();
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
  turretPlayer.setMasterVolume(v);
  volumeVal.textContent = `${Math.round(v * 100)}%`;
});

document.getElementById('stop-all-btn')!.addEventListener('click', () => {
  stopSequence();
  turretPlayer.stopAll(true);
  for (const ui of cards) {
    ui.demo = null;
    turretPlayer.stopReload(ui.id);
    syncButtons(ui);
  }
});

/* ───────────── 主循环 ───────────── */

for (const [index, id] of TURRET_ORDER.entries()) {
  const ui = buildCard(id, index);
  cards.push(ui);
  grid.append(ui.root);
}

function tick(nowPerf: number): void {
  // 连播调度
  if (seq.active) {
    const anyDemo = cards.some((c) => c.demo !== null);
    if (!anyDemo && nowPerf >= seq.nextPerf) {
      if (seq.index < cards.length) {
        const nextUi = cards[seq.index];
        seq.index++;
        const duration = getTurretDemoDuration(nextUi.reloadTime);
        beginCombinedDemo(nextUi);
        seq.nextPerf = nowPerf + duration * 1000 + 750;
      } else {
        stopSequence();
      }
    }
  }

  for (const ui of cards) {
    if (turretPlayer.isRunning && !ui.voiceReady) ensureVoice(ui);

    let targetOmega = 0;
    let liveLabel = '就绪 · 点击解锁声音后移入沙盘瞄准';
    let isLive = false;

    if (ui.demo) {
      const t = (nowPerf - ui.demo.startPerf) / 1000;
      const teleBefore = turretPlayer.getTelemetry(ui.id);
      const currentAngle = teleBefore ? teleBefore.angle : ui.fallbackAngle;
      const maxAcc = turretMaxTurnAcceleration(ui.powerPU, ui.spec);

      if (ui.demo.kind === 'combined') {
        const st = getTurretDemoState(t, ui.reloadTime);
        targetOmega = computeTraverseTargetOmega(currentAngle, st.aimAngle, ui.evalTur.maxSpeed, maxAcc);
        liveLabel = st.label;
      } else {
        targetOmega = getTurretTraverseCycleOmega(t, ui.evalTur.maxSpeed);
        liveLabel = `纯转动：${getTurretTraverseCycleLabel(t)}`;
      }
      isLive = true;
      if (t >= ui.demo.duration) {
        stopCardDemo(ui);
        liveLabel = '演示结束';
      }
    } else if (ui.aimMode === 'manual') {
      targetOmega = ui.manualOmega * ui.evalTur.maxSpeed;
      isLive = Math.abs(targetOmega) > 0.01 || Math.abs(turretPlayer.getTelemetry(ui.id)?.omega ?? 0) > 0.05;
      liveLabel = isLive ? `手动定速转向 ${Math.round(ui.manualOmega * 100)}%` : '手动模式 · 拖动滑块给转速';
    } else if (ui.mouseInside) {
      const teleBefore = turretPlayer.getTelemetry(ui.id);
      const currentAngle = teleBefore ? teleBefore.angle : ui.fallbackAngle;
      const aimAngle = Math.atan2(ui.mouseY - TY, ui.mouseX - TX);
      const maxAcc = turretMaxTurnAcceleration(ui.powerPU, ui.spec);
      targetOmega = computeTraverseTargetOmega(currentAngle, aimAngle, ui.evalTur.maxSpeed, maxAcc);
      const absErr = Math.abs(wrapAngle(aimAngle - currentAngle));
      isLive = Math.abs(targetOmega) > 0.01;
      liveLabel = absErr > 0.06 ? '方向机追踪目标中' : '已对准目标（微调）';
    }

    turretPlayer.setTargetOmega(ui.id, targetOmega);

    // 读取合成器实际物理角速度/角度（声音与画面完全一致）
    const turTel = turretPlayer.getTelemetry(ui.id);
    const relTel = turretPlayer.getReloadTelemetry(ui.id);
    const angle = turTel ? turTel.angle : ui.fallbackAngle;
    const omegaDeg = turTel ? turTel.omegaDeg : 0;
    const load01 = turTel ? turTel.load01 : 0;
    ui.fallbackAngle = angle;

    const reloading = relTel?.isReloading ?? false;
    const reloadProgress = relTel ? relTel.progress01 : 0;

    // UI 文本与进度条
    let pillContent = liveLabel;
    if (ui.tipFlashUntil > nowPerf) {
      pillContent = ui.tipFlashText;
    } else if (reloading && relTel) {
      pillContent = `换弹中 · ${relTel.phase} · ${relTel.reloadLeft.toFixed(2)}s`;
      isLive = true;
    }
    ui.pillText.textContent = pillContent;
    ui.pill.classList.toggle('is-live', isLive || reloading);

    ui.omegaFill.style.width = `${Math.min(100, (Math.abs(omegaDeg) / Math.max(1, ui.evalTur.maxSpeedDeg)) * 100).toFixed(1)}%`;
    ui.omegaVal.textContent = `${Math.abs(omegaDeg).toFixed(0)}°/s`;
    ui.loadFill.style.width = `${Math.min(100, load01 * 100).toFixed(1)}%`;
    ui.loadVal.textContent = `${Math.round(load01 * 100)}%`;
    if (reloading) {
      ui.reloadFill.style.width = `${Math.max(0, Math.min(100, reloadProgress * 100)).toFixed(1)}%`;
      ui.reloadVal.textContent = `${Math.round(reloadProgress * 100)}%`;
    } else {
      ui.reloadFill.style.width = '0%';
      ui.reloadVal.textContent = '就绪';
    }

    drawArena(ui, angle, reloadProgress, reloading);
  }

  requestAnimationFrame(tick);
}

/* ───────────── 沙盘绘制 ───────────── */

function drawArena(ui: TurretCardUI, angle: number, reloadProgress: number, reloading: boolean): void {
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

  // 网格与场地边界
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

  // 方位刻度圈（0° 向右，顺时针）
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(TX, TY, 86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r0 = i % 6 === 0 ? 77 : 82;
    ctx.moveTo(TX + Math.cos(a) * r0, TY + Math.sin(a) * r0);
    ctx.lineTo(TX + Math.cos(a) * 86, TY + Math.sin(a) * 86);
  }
  ctx.stroke();

  // 鼠标准星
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

  // 座圈底座与齿纹
  ctx.fillStyle = '#101c31';
  ctx.strokeStyle = '#2c405f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(TX, TY, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2;
    ctx.moveTo(TX + Math.cos(a) * 41, TY + Math.sin(a) * 41);
    ctx.lineTo(TX + Math.cos(a) * 46, TY + Math.sin(a) * 46);
  }
  ctx.stroke();

  // 换弹进度环（装填中亮起，声尽即消失）
  if (reloading) {
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(TX, TY, 53, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, reloadProgress)));
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  // 旋转炮塔：身管 + 炮口制退器 + 炮塔座体 + 炮盾 + 识别色条
  ctx.save();
  ctx.translate(TX, TY);
  ctx.rotate(angle);

  ctx.fillStyle = '#22344f';
  ctx.strokeStyle = '#3f5b80';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(16, -7, 92, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2c4262';
  ctx.beginPath();
  ctx.rect(100, -10, 16, 20);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#16263f';
  ctx.strokeStyle = '#3b557a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-40, -26);
  ctx.lineTo(24, -22);
  ctx.lineTo(34, -10);
  ctx.lineTo(34, 10);
  ctx.lineTo(24, 22);
  ctx.lineTo(-40, 26);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1d3250';
  ctx.beginPath();
  ctx.rect(28, -18, 10, 36);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = ui.accent;
  ctx.beginPath();
  ctx.rect(-30, -4, 26, 8);
  ctx.fill();

  ctx.fillStyle = '#0f1c31';
  ctx.beginPath();
  ctx.arc(-18, 0, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();

  // 中心轴心点
  ctx.fillStyle = '#0b1424';
  ctx.beginPath();
  ctx.arc(TX, TY, 4, 0, Math.PI * 2);
  ctx.fill();
}

requestAnimationFrame(tick);
