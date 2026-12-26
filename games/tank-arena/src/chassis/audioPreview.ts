import './preview.css';
import './audioPreview.css';
import { CHASSIS_MODELS, CHASSIS_ORDER, type ChassisId, type ChassisModel } from './chassisModel';
import { renderChassisCanvas } from './chassisTexture';
import { corePower, CORE_POWER_PEAKS } from './corePower.ts';
import { maxSpeed, maxTurnSpeed, radToDeg } from './mobility.ts';
import { armorWeight } from './armor.ts';
import {
  CHASSIS_ACTION_LABELS,
  CHASSIS_SOUND_SPECS,
  MANEUVER_DURATION,
  MANEUVER_START_AT,
  MANEUVER_STOP_AT,
  getManeuverEvents,
  getManeuverStateAt,
  coreResonanceAt,
  type ChassisActionSound,
} from './chassisAudio';
import { ChassisAudioEngine } from './chassisAudioPlayer';

const engine = new ChassisAudioEngine();

const grid = document.getElementById('audio-grid');
if (!grid) throw new Error('找不到 #audio-grid');

let globalArmorLevel = 0;
let coreMode: 'perPeak' | 'unified' = 'perPeak';
let unifiedCoreSpec = 0.6395;

function effectiveCoreSpec(id: ChassisId): number {
  return coreMode === 'unified' ? unifiedCoreSpec : CHASSIS_MODELS[id].peak.x;
}

/* ───── 只读联动 armor.ts / mobility.ts（由并行模块提供真实质量-极速-转向拮抗） ───── */

const NON_ARMOR_WEIGHT_TON: Record<ChassisId, number> = {
  'armored-car': 7,
  'light-tank': 13,
  'medium-tank': 22,
  'heavy-tank': 38,
};
const ARMOR_LEVEL_THICKNESS_MM = [30, 80, 130] as const;

interface MobilitySnapshot {
  totalWeight: number;
  thicknessMm: number;
  vMax: number; // 格/秒
  turnDeg: number; // °/秒
  speedRatio: number; // 当前 v_max / 本底盘轻装峰值 v_max
  turnRatio: number;
}

function mobilityFor(id: ChassisId, coreSpec: number, armorLevel: number): MobilitySnapshot {
  const lv = Math.min(2, Math.max(0, Math.round(armorLevel)));
  const thicknessMm = ARMOR_LEVEL_THICKNESS_MM[lv];
  const opts = { profile: id };
  const totalWeight = NON_ARMOR_WEIGHT_TON[id] + armorWeight(thicknessMm, opts);
  const refWeight = NON_ARMOR_WEIGHT_TON[id] + armorWeight(ARMOR_LEVEL_THICKNESS_MM[0], opts);
  const refX = CHASSIS_MODELS[id].peak.x;

  const vMax = maxSpeed(coreSpec, totalWeight, opts);
  const vRef = maxSpeed(refX, refWeight, opts);
  const tNow = maxTurnSpeed(coreSpec, totalWeight, opts);
  const tRef = maxTurnSpeed(refX, refWeight, opts);

  return {
    totalWeight,
    thicknessMm,
    vMax,
    turnDeg: radToDeg(tNow),
    speedRatio: vRef > 0 ? Math.min(1.15, Math.max(0.25, vMax / vRef)) : 1,
    turnRatio: tRef > 0 ? Math.min(1.15, Math.max(0.3, tNow / tRef)) : 1,
  };
}

/* ───────────────────────── 全局控制：核心规格 / 装甲 / 音量 ───────────────────────── */

const coreSlider = document.getElementById('global-core-slider') as HTMLInputElement;
const coreReadout = document.getElementById('core-readout') as HTMLElement;
const coreTicks = document.getElementById('core-ticks') as HTMLElement;
const coreChips = document.getElementById('core-preset-chips') as HTMLElement;
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement;
const volumeVal = document.getElementById('volume-val') as HTMLElement;

for (const p of CORE_POWER_PEAKS) {
  const tick = document.createElement('i');
  tick.className = 'core-tick';
  tick.style.left = `${p.x * 100}%`;
  tick.title = `动力峰 ${p.index}: x=${p.x}`;
  coreTicks.append(tick);
}

function updateCoreReadout(): void {
  if (coreMode === 'perPeak') {
    coreReadout.textContent = '各自动力峰（19 / 25 / 31 / 37 直径）';
  } else {
    const p = corePower(unifiedCoreSpec);
    const r = coreResonanceAt(unifiedCoreSpec);
    coreReadout.textContent = `x=${unifiedCoreSpec.toFixed(3)} · P=${p.toFixed(3)} PU · 共振 ${(r * 100).toFixed(0)}%`;
  }
  coreSlider.value = String(unifiedCoreSpec);
}

function renderCoreChips(): void {
  coreChips.innerHTML = '';
  const peaks = [
    { label: '峰1 · 装甲车', x: CORE_POWER_PEAKS[0].x },
    { label: '峰2 · 轻坦', x: CORE_POWER_PEAKS[1].x },
    { label: '峰3 · 中坦', x: CORE_POWER_PEAKS[2].x },
    { label: '峰4 · 重坦', x: CORE_POWER_PEAKS[3].x },
    { label: '谷底 0.467', x: 0.467 },
  ];
  for (const item of peaks) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      coreMode = 'unified';
      unifiedCoreSpec = item.x;
      updateCoreReadout();
      renderCoreChips();
      refreshAllCoreParams();
    });
    coreChips.append(btn);
  }
  const ownBtn = document.createElement('button');
  ownBtn.type = 'button';
  ownBtn.className = `chip-btn${coreMode === 'perPeak' ? ' is-active' : ''}`;
  ownBtn.textContent = '各自动力峰（默认）';
  ownBtn.addEventListener('click', () => {
    coreMode = 'perPeak';
    updateCoreReadout();
    renderCoreChips();
    refreshAllCoreParams();
  });
  coreChips.append(ownBtn);
}

coreSlider.addEventListener('input', () => {
  coreMode = 'unified';
  unifiedCoreSpec = Number(coreSlider.value);
  updateCoreReadout();
  renderCoreChips();
  refreshAllCoreParams();
});

volumeSlider.addEventListener('input', () => {
  const v = Number(volumeSlider.value);
  engine.setMasterVolume(v);
  volumeVal.textContent = `${Math.round(v * 100)}%`;
});

const armorSeg = document.getElementById('armor-segmented') as HTMLElement;
armorSeg.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    globalArmorLevel = Number(btn.dataset.armor ?? 0);
    armorSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    refreshAllCoreParams();
  });
});

/* ───────────────────────── 卡片控制与沙盘动画状态 ───────────────────────── */

const STAGE_W = 420;
const STAGE_H = 220;

interface DemoRun {
  startAudioTime: number;
  fired: number;
}

interface CardUI {
  id: ChassisId;
  model: ChassisModel;
  accent: string;
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  phasePill: HTMLElement;
  phaseText: HTMLElement;
  speedVal: HTMLElement;
  throttleVal: HTMLElement;
  turnVal: HTMLElement;
  rpmFill: HTMLElement;
  speedFill: HTMLElement;
  purityFill: HTMLElement;
  driveBtn: HTMLButtonElement;
  coreBtn: HTMLButtonElement;
  demoBtn: HTMLButtonElement;
  speedSlider: HTMLInputElement;
  throttleSlider: HTMLInputElement;
  turnSlider: HTMLInputElement;
  mobilityLine: HTMLElement;
  actionBtns: HTMLButtonElement[];
  speed: number;
  throttle: number;
  turn: number;
  driveOn: boolean;
  coreSolo: boolean;
  demo: DemoRun | null;
  px: number;
  py: number;
  heading: number;
  trail: Array<{ x: number; y: number; life: number }>;
  trailTimer: number;
}

const cards: CardUI[] = [];
const spriteCache = new Map<string, HTMLCanvasElement>();

function getSprite(id: ChassisId, coreSpec: number, armorLevel: number): HTMLCanvasElement {
  const key = `${id}|${Math.round(coreSpec * 70)}|${armorLevel}`;
  let sprite = spriteCache.get(key);
  if (!sprite) {
    sprite = renderChassisCanvas(id, { pixelSize: 192, coreSpec, armorLevel });
    spriteCache.set(key, sprite);
    if (spriteCache.size > 80) {
      const firstKey = spriteCache.keys().next().value;
      if (firstKey) spriteCache.delete(firstKey);
    }
  }
  return sprite;
}

function makeSliderLine(label: string, min: number, max: number, step: number, value: number, onInput: (v: number, valEl: HTMLElement) => void): { line: HTMLElement; slider: HTMLInputElement; valEl: HTMLElement } {
  const line = document.createElement('div');
  line.className = 'slider-line';
  const name = document.createElement('span');
  name.className = 'slider-name';
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'slider';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.setAttribute('aria-label', label);
  const valEl = document.createElement('span');
  valEl.className = 'slider-val';
  valEl.textContent = value.toFixed(2);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valEl.textContent = v.toFixed(2);
    onInput(v, valEl);
  });
  line.append(name, input, valEl);
  return { line, slider: input, valEl };
}

function buildCard(id: ChassisId, index: number): CardUI {
  const model = CHASSIS_MODELS[id];
  const spec = CHASSIS_SOUND_SPECS[id];

  const card = document.createElement('article');
  card.className = 'chassis-card audio-card';
  card.style.setProperty('--accent', model.accent);
  card.dataset.chassis = id;

  const head = document.createElement('header');
  head.className = 'card-head';
  head.innerHTML = `
    <div class="card-heading">
      <span class="card-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="card-en">${model.nameEn.toUpperCase()} SOUND</span>
    </div>
    <span class="accent-chip"><i></i>${spec.keywords.join(' · ')}</span>
  `;

  const stage = document.createElement('div');
  stage.className = 'audio-stage';
  const canvas = document.createElement('canvas');
  canvas.className = 'audio-stage-canvas';
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');

  const phasePill = document.createElement('span');
  phasePill.className = 'stage-phase-pill';
  phasePill.innerHTML = '<i></i><span class="phase-text">待机</span>';
  const phaseText = phasePill.querySelector<HTMLElement>('.phase-text')!;

  const hint = document.createElement('span');
  hint.className = 'stage-hint';
  hint.textContent = 'HEADING +X · 实时同步';
  stage.append(canvas, phasePill, hint);

  const meterRow = document.createElement('div');
  meterRow.className = 'meter-row';
  const meters: Record<string, HTMLElement> = {};
  for (const [key, label] of [
    ['rpm', '动力转速'],
    ['speed', '行进速率'],
    ['purity', '核心共鸣'],
  ]) {
    const item = document.createElement('div');
    item.className = 'meter-item';
    item.innerHTML = `<div class="meter-label"><span>${label}</span></div><div class="meter-track"><div class="meter-fill"></div></div>`;
    meterRow.append(item);
    meters[key] = item.querySelector<HTMLElement>('.meter-fill')!;
  }

  const ui: CardUI = {
    id,
    model,
    accent: model.accent,
    root: card,
    canvas,
    ctx,
    phasePill,
    phaseText,
    speedVal: null as unknown as HTMLElement,
    throttleVal: null as unknown as HTMLElement,
    turnVal: null as unknown as HTMLElement,
    rpmFill: meters.rpm,
    speedFill: meters.speed,
    purityFill: meters.purity,
    driveBtn: null as unknown as HTMLButtonElement,
    coreBtn: null as unknown as HTMLButtonElement,
    demoBtn: null as unknown as HTMLButtonElement,
    speedSlider: null as unknown as HTMLInputElement,
    throttleSlider: null as unknown as HTMLInputElement,
    turnSlider: null as unknown as HTMLInputElement,
    mobilityLine: null as unknown as HTMLElement,
    actionBtns: [],
    speed: 0.58,
    throttle: 0.65,
    turn: 0,
    driveOn: false,
    coreSolo: false,
    demo: null,
    px: -64,
    py: 18,
    heading: -0.12,
    trail: [],
    trailTimer: 0,
  };

  const controls = document.createElement('div');
  controls.className = 'audio-controls';

  const mainRow = document.createElement('div');
  mainRow.className = 'btn-row';
  const driveBtn = document.createElement('button');
  driveBtn.type = 'button';
  driveBtn.className = 'btn';
  driveBtn.textContent = '▶ 行进循环';
  driveBtn.addEventListener('click', () => {
    void (async () => {
      await engine.unlock();
      if (ui.demo) stopCardDemo(ui);
      ui.driveOn = !ui.driveOn;
      if (ui.driveOn) ui.coreSolo = false;
      engine.setCoreSolo(id, ui.coreSolo);
      const m = mobilityFor(id, effectiveCoreSpec(id), globalArmorLevel);
      engine.setDrive(id, ui.driveOn, {
        speed: ui.speed * m.speedRatio,
        throttle: ui.throttle,
        turn: ui.turn * m.turnRatio,
        coreSpec: effectiveCoreSpec(id),
        armorLevel: globalArmorLevel,
      });
      syncButtons(ui);
    })();
  });

  const coreBtn = document.createElement('button');
  coreBtn.type = 'button';
  coreBtn.className = 'btn';
  coreBtn.textContent = '◉ 核心共鸣独奏';
  coreBtn.title = '只听能量核心共鸣声部，配合顶部「核心规格 x」滑块对比峰上与谷底音色';
  coreBtn.addEventListener('click', () => {
    void (async () => {
      await engine.unlock();
      ui.coreSolo = !ui.coreSolo;
      engine.setCoreSolo(id, ui.coreSolo);
      if (ui.coreSolo) {
        engine.setMotionState(id, { coreSpec: effectiveCoreSpec(id) });
      }
      syncButtons(ui);
    })();
  });
  mainRow.append(driveBtn, coreBtn);

  const actionRow = document.createElement('div');
  actionRow.className = 'btn-row';
  const actionIds: ChassisActionSound[] = ['start', 'stop', 'pivot', 'bump'];
  for (const action of actionIds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-action';
    btn.textContent = CHASSIS_ACTION_LABELS[action];
    btn.addEventListener('click', () => {
      void (async () => {
        await engine.unlock();
        if (ui.demo) stopCardDemo(ui);
        if (action === 'stop') {
          ui.driveOn = false;
        }
        if (action === 'start') {
          // 启动后保持怠速运转（若用户正在行进循环则保持速度）
          engine.setMotionState(id, {
            coreSpec: effectiveCoreSpec(id),
            armorLevel: globalArmorLevel,
            speed: ui.driveOn ? ui.speed : 0,
            throttle: ui.driveOn ? ui.throttle : 0.14,
          });
        }
        engine.trigger(id, action, 1, {
          coreSpec: effectiveCoreSpec(id),
          armorLevel: globalArmorLevel,
        });
        syncButtons(ui);
      })();
    });
    ui.actionBtns.push(btn);
    actionRow.append(btn);
  }

  const demoRow = document.createElement('div');
  demoRow.className = 'btn-row';
  const demoBtn = document.createElement('button');
  demoBtn.type = 'button';
  demoBtn.className = 'btn btn-demo';
  demoBtn.textContent = `▶ 完整机动演示（${MANEUVER_DURATION.toFixed(1)}s：启动→加速→转向→越障→熄火）`;
  demoBtn.addEventListener('click', () => {
    if (ui.demo) {
      stopCardDemo(ui);
      stopSequence();
    } else {
      stopSequence();
      void startCardDemo(ui);
    }
  });
  demoRow.append(demoBtn);

  controls.append(mainRow, actionRow, demoRow);

  const mobilityLine = document.createElement('div');
  mobilityLine.className = 'mobility-line';
  ui.mobilityLine = mobilityLine;

  const sliderStack = document.createElement('div');
  sliderStack.className = 'slider-stack';
  const sSpeed = makeSliderLine('速度 speed', -1, 1, 0.01, ui.speed, (v) => {
    ui.speed = v;
    pushMotion(ui);
  });
  const sThrottle = makeSliderLine('油门负载', 0, 1, 0.01, ui.throttle, (v) => {
    ui.throttle = v;
    pushMotion(ui);
  });
  const sTurn = makeSliderLine('转向 turn', -1, 1, 0.01, ui.turn, (v) => {
    ui.turn = v;
    pushMotion(ui);
  });
  ui.speedSlider = sSpeed.slider;
  ui.speedVal = sSpeed.valEl;
  ui.throttleSlider = sThrottle.slider;
  ui.throttleVal = sThrottle.valEl;
  ui.turnSlider = sTurn.slider;
  ui.turnVal = sTurn.valEl;
  // 首次按下任意滑块即解锁音频上下文
  sliderStack.addEventListener('pointerdown', () => {
    void engine.unlock();
  });
  sliderStack.append(sSpeed.line, sThrottle.line, sTurn.line);

  const details = document.createElement('details');
  details.className = 'spec-details';
  details.innerHTML = `
    <summary>声学设计说明（${model.name}）</summary>
    <p><strong>整体定位：</strong>${spec.description}</p>
    <p><strong>动力源：</strong>${spec.engineNote}</p>
    <p><strong>行进机构：</strong>${spec.motionNote}</p>
    <p><strong>核心共鸣：</strong>${spec.coreNote}</p>
  `;

  const foot = document.createElement('footer');
  foot.className = 'audio-foot';
  foot.innerHTML = `<span>BAKED: ${id}-*.wav</span><span>${model.size.length}×${model.size.width} · 峰值 x=${model.peak.x.toFixed(3)}</span>`;

  ui.driveBtn = driveBtn;
  ui.coreBtn = coreBtn;
  ui.demoBtn = demoBtn;
  card.append(head, stage, meterRow, controls, mobilityLine, sliderStack, details, foot);
  updateMobilityLine(ui);
  return ui;
}

function updateMobilityLine(ui: CardUI): void {
  const m = mobilityFor(ui.id, effectiveCoreSpec(ui.id), globalArmorLevel);
  ui.mobilityLine.textContent = `机动联动：总重 ${m.totalWeight.toFixed(1)} t（甲 ${m.thicknessMm}mm）· 极速 ${m.vMax.toFixed(2)} 格/s · 转向 ${m.turnDeg.toFixed(0)}°/s`;
}

function pushMotion(ui: CardUI): void {
  updateMobilityLine(ui);
  if (ui.demo) return;
  const m = mobilityFor(ui.id, effectiveCoreSpec(ui.id), globalArmorLevel);
  // 滑块代表驾驶意图；实际速度受装甲/核心功率上限限制，动力不足时负载（油门）占比升高
  const effSpeed = ui.speed * m.speedRatio;
  const overload = Math.abs(ui.speed) / Math.max(0.3, m.speedRatio);
  const effThrottle = Math.min(1, ui.throttle * (0.7 + 0.35 * Math.min(1.4, overload)));
  engine.setMotionState(ui.id, {
    speed: effSpeed,
    throttle: effThrottle,
    turn: ui.turn * m.turnRatio,
    coreSpec: effectiveCoreSpec(ui.id),
    armorLevel: globalArmorLevel,
  });
}

function refreshAllCoreParams(): void {
  for (const ui of cards) {
    updateMobilityLine(ui);
    if (ui.coreSolo) {
      engine.setMotionState(ui.id, {
        coreSpec: effectiveCoreSpec(ui.id),
        armorLevel: globalArmorLevel,
      });
    } else if (!ui.demo) {
      pushMotion(ui);
    }
  }
}

function syncButtons(ui: CardUI): void {
  ui.driveBtn.classList.toggle('is-on', ui.driveOn);
  ui.driveBtn.textContent = ui.driveOn ? '⏸ 停止行进循环' : '▶ 行进循环';
  ui.coreBtn.classList.toggle('is-on', ui.coreSolo);
  ui.coreBtn.textContent = ui.coreSolo ? '◉ 关闭核心独奏' : '◉ 核心共鸣独奏';
  ui.demoBtn.classList.toggle('is-playing', ui.demo !== null);
  ui.demoBtn.textContent = ui.demo ? '⏹ 停止机动演示' : `▶ 完整机动演示（${MANEUVER_DURATION.toFixed(1)}s：启动→加速→转向→越障→熄火）`;

  const lockManual = ui.demo !== null;
  ui.driveBtn.disabled = lockManual;
  ui.speedSlider.disabled = lockManual;
  ui.throttleSlider.disabled = lockManual;
  ui.turnSlider.disabled = lockManual;
}

/* ───────────────────────── 机动演示与四底盘连播 ───────────────────────── */

const maneuverEvents = getManeuverEvents();

async function startCardDemo(ui: CardUI, fromSequence = false): Promise<void> {
  await engine.unlock();
  if (!fromSequence) stopSequence();

  // 先停掉当前卡片已有状态
  engine.setDrive(ui.id, false);
  engine.setCoreSolo(ui.id, false);
  ui.coreSolo = false;

  ui.demo = { startAudioTime: engine.getAudioTime() + 0.06, fired: 0 };
  ui.px = -96;
  ui.py = 34;
  ui.heading = -0.18;
  ui.trail = [];
  syncButtons(ui);
}

function stopCardDemo(ui: CardUI): void {
  ui.demo = null;
  ui.driveOn = false;
  engine.setDrive(ui.id, false);
  ui.speedSlider.value = String(ui.speed);
  syncButtons(ui);
}

const sequenceState = {
  active: false,
  index: 0,
  nextStartAudioTime: 0,
};

const sequenceBtn = document.getElementById('sequence-btn') as HTMLButtonElement;
sequenceBtn.addEventListener('click', () => {
  if (sequenceState.active) {
    stopSequence();
    engine.stopAll(false);
    for (const ui of cards) {
      if (ui.demo) stopCardDemo(ui);
      ui.driveOn = false;
      syncButtons(ui);
    }
  } else {
    for (const ui of cards) {
      if (ui.demo) stopCardDemo(ui);
      ui.driveOn = false;
      ui.coreSolo = false;
      engine.setCoreSolo(ui.id, false);
      engine.setDrive(ui.id, false);
      syncButtons(ui);
    }
    sequenceState.active = true;
    sequenceState.index = 0;
    sequenceState.nextStartAudioTime = 0;
    sequenceBtn.classList.add('btn-danger');
    sequenceBtn.textContent = '⏹ 停止连播';
  }
});

function stopSequence(): void {
  sequenceState.active = false;
  sequenceBtn.classList.remove('btn-danger');
  sequenceBtn.textContent = '▶ 依次试听四底盘';
}

document.getElementById('stop-all-btn')!.addEventListener('click', () => {
  stopSequence();
  engine.stopAll(true);
  for (const ui of cards) {
    ui.demo = null;
    ui.driveOn = false;
    ui.coreSolo = false;
    ui.speed = 0;
    ui.turn = 0;
    ui.speedSlider.value = '0';
    ui.turnSlider.value = '0';
    ui.speedVal.textContent = '0.00';
    ui.turnVal.textContent = '0.00';
    syncButtons(ui);
  }
});

/* ───────────────────────── 构建卡片 & 主循环 ───────────────────────── */

for (const [index, id] of CHASSIS_ORDER.entries()) {
  const ui = buildCard(id, index);
  cards.push(ui);
  grid.append(ui.root);
  // 初始化离屏渲染一次贴图，预热缓存
  getSprite(id, effectiveCoreSpec(id), globalArmorLevel);
}

updateCoreReadout();
renderCoreChips();

let lastPerf = performance.now();

function tick(nowPerf: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (nowPerf - lastPerf) / 1000));
  lastPerf = nowPerf;
  const audioNow = engine.getAudioTime();

  // 连播队列推进
  if (sequenceState.active) {
    const anyDemoRunning = cards.some((c) => c.demo !== null);
    if (!anyDemoRunning) {
      if (sequenceState.nextStartAudioTime === 0) {
        sequenceState.nextStartAudioTime = audioNow + 0.45;
      }
      if (audioNow >= sequenceState.nextStartAudioTime) {
        if (sequenceState.index < CHASSIS_ORDER.length) {
          const nextId = CHASSIS_ORDER[sequenceState.index];
          const nextUi = cards.find((c) => c.id === nextId)!;
          sequenceState.index++;
          sequenceState.nextStartAudioTime = audioNow + (MANEUVER_DURATION + 0.5);
          void startCardDemo(nextUi, true);
        } else {
          stopSequence();
        }
      }
    }
  }

  for (const ui of cards) {
    // 演示状态推进（使用音频时钟对齐触发点）
    if (ui.demo) {
      const t = audioNow - ui.demo.startAudioTime;
      while (ui.demo.fired < maneuverEvents.length && maneuverEvents[ui.demo.fired].time <= t + 1e-4) {
        engine.trigger(ui.id, maneuverEvents[ui.demo.fired].action, 1, {
          coreSpec: effectiveCoreSpec(ui.id),
          armorLevel: globalArmorLevel,
        });
        ui.demo.fired++;
      }

      const frame = getManeuverStateAt(ui.id, Math.max(0, t));
      const drivingWindow = t >= MANEUVER_START_AT && t < MANEUVER_STOP_AT;
      engine.setDrive(ui.id, drivingWindow, {
        throttle: frame.state.throttle,
        speed: frame.state.speed,
        turn: frame.state.turn,
        coreSpec: effectiveCoreSpec(ui.id),
        armorLevel: globalArmorLevel,
      });
      if (!drivingWindow && t >= MANEUVER_STOP_AT) {
        // 熄火滑行段：保留速度衰减曲线让履带余动自然停下
        engine.setMotionState(ui.id, { speed: frame.state.speed, turn: 0, throttle: 0 });
      }

      ui.phaseText.textContent = t < MANEUVER_START_AT ? '准备点火' : frame.phase;
      ui.phasePill.classList.add('is-live');

      if (t >= MANEUVER_DURATION) {
        ui.demo = null;
        ui.driveOn = false;
        ui.speed = 0;
        ui.turn = 0;
        ui.speedSlider.value = '0';
        ui.turnSlider.value = '0';
        ui.speedVal.textContent = '0.00';
        ui.turnVal.textContent = '0.00';
        syncButtons(ui);
      }
    }

    // 动画遥测（优先取合成器内部平滑状态，实现画面与声音严格同步）
    const tele = engine.getTelemetry(ui.id);
    const synthSpeed = tele ? tele.speed : 0;
    const synthTurn = tele ? tele.turn : 0;
    const rpm = tele ? tele.rpm : 0;
    const purity = tele ? tele.purity : coreResonanceAt(effectiveCoreSpec(ui.id));

    // 非播放状态但用户拖了转向/速度时给一个轻微静止姿态反馈
    const idleWobble = ui.coreSolo ? Math.sin(nowPerf * 0.003) * 0.03 : 0;
    const mob = mobilityFor(ui.id, effectiveCoreSpec(ui.id), globalArmorLevel);
    const turnRate = (ui.id === 'armored-car' ? 2.8 : ui.id === 'light-tank' ? 3.1 : ui.id === 'medium-tank' ? 2.2 : 1.55) * mob.turnRatio;
    const topPx = (ui.id === 'armored-car' ? 82 : ui.id === 'light-tank' ? 74 : ui.id === 'medium-tank' ? 62 : 46) * mob.speedRatio;

    ui.heading += synthTurn * turnRate * dt + idleWobble * dt;
    ui.px += Math.cos(ui.heading) * synthSpeed * topPx * dt;
    ui.py += Math.sin(ui.heading) * synthSpeed * topPx * dt;

    // 舞台边界内柔和折返
    const marginX = 76;
    const marginY = 48;
    const limX = STAGE_W / 2 - marginX;
    const limY = STAGE_H / 2 - marginY;
    if (ui.px < -limX || ui.px > limX) {
      ui.px = Math.max(-limX, Math.min(limX, ui.px));
      ui.heading = Math.PI - ui.heading;
    }
    if (ui.py < -limY || ui.py > limY) {
      ui.py = Math.max(-limY, Math.min(limY, ui.py));
      ui.heading = -ui.heading;
    }

    // 尾迹
    ui.trailTimer += dt;
    const moving = Math.abs(synthSpeed) > 0.08 || Math.abs(synthTurn) > 0.2;
    if (moving && ui.trailTimer > 0.06) {
      ui.trailTimer = 0;
      ui.trail.push({ x: STAGE_W / 2 + ui.px, y: STAGE_H / 2 + ui.py, life: 1 });
      if (ui.trail.length > 70) ui.trail.shift();
    }
    for (const p of ui.trail) p.life -= dt * 0.8;
    ui.trail = ui.trail.filter((p) => p.life > 0);

    drawStage(ui, nowPerf, purity, synthSpeed);

    // 仪表与状态更新
    ui.rpmFill.style.width = `${Math.min(100, rpm * 100).toFixed(1)}%`;
    ui.speedFill.style.width = `${Math.min(100, Math.abs(synthSpeed) * 100).toFixed(1)}%`;
    ui.purityFill.style.width = `${Math.min(100, purity * 100).toFixed(1)}%`;

    const isLive = Boolean(ui.driveOn || ui.demo || ui.coreSolo || rpm > 0.03 || Math.abs(synthSpeed) > 0.04);
    ui.phasePill.classList.toggle('is-live', isLive);
    if (!ui.demo) {
      ui.phaseText.textContent = tele ? tele.phaseLabel : ui.coreSolo ? '核心共鸣独奏' : '待机';
    }
  }

  requestAnimationFrame(tick);
}

function drawStage(ui: CardUI, nowPerf: number, purity: number, speed: number): void {
  const { ctx, canvas } = ui;
  const dpr = window.devicePixelRatio || 1;
  const targetW = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const targetH = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(canvas.width / STAGE_W, 0, 0, canvas.height / STAGE_H, 0, 0);

  // 背景
  ctx.fillStyle = '#0a1324';
  ctx.fillRect(0, 0, STAGE_W, STAGE_H);

  // 细网格
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 12; x < STAGE_W; x += 24) {
    ctx.moveTo(x, 10);
    ctx.lineTo(x, STAGE_H - 10);
  }
  for (let y = 12; y < STAGE_H; y += 24) {
    ctx.moveTo(10, y);
    ctx.lineTo(STAGE_W - 10, y);
  }
  ctx.stroke();

  // 场地边框
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.strokeRect(10.5, 10.5, STAGE_W - 21, STAGE_H - 21);

  // 中心准星
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.beginPath();
  ctx.moveTo(STAGE_W / 2 - 12, STAGE_H / 2);
  ctx.lineTo(STAGE_W / 2 + 12, STAGE_H / 2);
  ctx.moveTo(STAGE_W / 2, STAGE_H / 2 - 12);
  ctx.lineTo(STAGE_W / 2, STAGE_H / 2 + 12);
  ctx.stroke();

  // 尾迹点
  for (const p of ui.trail) {
    ctx.fillStyle = `rgba(148, 163, 184, ${(p.life * 0.22).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const cx = STAGE_W / 2 + ui.px;
  const cy = STAGE_H / 2 + ui.py;

  // 核心共鸣脉冲外环（纯视觉辅助，反映当前共振纯净度呼吸）
  if (purity > 0.05) {
    const pulseHz = CHASSIS_SOUND_SPECS[ui.id].corePulseHz;
    const pulse = 0.5 + 0.5 * Math.sin(nowPerf * 0.001 * pulseHz * Math.PI * 2);
    const glowR = 34 + 22 * purity + 5 * pulse * purity;
    const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, glowR);
    grad.addColorStop(0, hexWithAlpha(ui.accent, 0.16 * purity * (ui.driveOn || ui.coreSolo || ui.demo ? 1.2 : 0.5)));
    grad.addColorStop(1, hexWithAlpha(ui.accent, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  // 底盘贴图（缓存离屏 Canvas 旋转绘制，60fps 无压力）
  const sprite = getSprite(ui.id, effectiveCoreSpec(ui.id), globalArmorLevel);
  const drawSize = 142;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ui.heading);
  ctx.drawImage(sprite, -drawSize / 2, -drawSize / 2, drawSize, drawSize);
  ctx.restore();

  // 速度向量细线
  if (Math.abs(speed) > 0.1) {
    ctx.strokeStyle = hexWithAlpha(ui.accent, 0.55);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ui.heading) * speed * 64, cy + Math.sin(ui.heading) * speed * 64);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(4)})`;
}

requestAnimationFrame(tick);
