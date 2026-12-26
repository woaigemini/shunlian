import './preview.css';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../catalog';
import { maxFlightDistance, weaponSustainedDps } from '../formulas';
import { WEAPON_MODELS, weaponMuzzlePoint, type WeaponModel } from '../weaponModel';
import {
  createFireFeedbackController,
  type WeaponFireFeedback,
  type WeaponFireVisualState,
} from '../fireFeedback';
import { paintWeaponFire } from '../weaponFireTexture';
import type { WeaponKind, WeaponSpec } from '../types';

const grid = document.getElementById('weapon-grid');
if (!grid) throw new Error('找不到 #weapon-grid');

const view = {
  recoil: 0,
  rotationDeg: 0,
  ringDiameter: 32,
  guides: true,
};

interface StageLayout {
  cx: number;
  cy: number;
  scale: number;
}

interface CardRef {
  id: WeaponKind;
  canvas: HTMLCanvasElement;
  element: HTMLElement;
  telemetry: HTMLElement;
  feedback: WeaponFireFeedback;
  layout: StageLayout;
}

const cards: CardRef[] = [];

/** 按“本体 + 炮口焰最大伸展 + 抛壳飞散余量”自动取景，保证开炮反馈不会被画布裁切 */
function computeLayout(model: WeaponModel, w: number, h: number): StageLayout {
  const flashUnit = Math.max(0.8, model.muzzleDevice.halfHeight / 4.0);
  const flashOuterR = (11 + 13) * flashUnit;
  const forwardExtent = model.muzzle[0] + flashOuterR * 1.7;

  let rearExtent = 0;
  for (const b of model.boxes) rearExtent = Math.min(rearExtent, b.x - b.w / 2);
  for (const s of model.barrels) rearExtent = Math.min(rearExtent, s.fromX);
  for (const c of model.channels) rearExtent = Math.min(rearExtent, c.fromX);
  rearExtent -= 13; // 抛壳向左上飞散余量

  let halfHeight = Math.max(model.mantlet.halfHeight + 4, flashOuterR);
  for (const c of model.channels) halfHeight = Math.max(halfHeight, Math.abs(c.y) + c.halfWidth + 2);
  halfHeight += 6;

  const padX = 24;
  const padY = 16;
  const scale = Math.min(
    (w - padX * 2) / (forwardExtent - rearExtent),
    (h - padY * 2) / (halfHeight * 2),
  );
  return { cx: padX - rearExtent * scale, cy: h / 2, scale };
}

function formatTelemetry(s: WeaponFireVisualState): string {
  const wheelDeg = Math.round((((s.feedWheelAngle * 180) / Math.PI) % 360 + 360) % 360);
  const status = s.isReloading ? `装填中 ${Math.round(s.reloadProgress * 100)}%` : '就绪';
  return [
    '开炮反馈',
    `供弹轮 ${wheelDeg}°`,
    `炮闩 ${Math.round(s.breechOpen * 100)}%`,
    `枪机 ${Math.round(s.boltCycle * 100)}%`,
    `膛内装填 ${Math.round(s.chamberLoad * 100)}%`,
    `膛温 ${Math.round(s.heatLevel * 100)}%`,
    `炮口焰 ${Math.round(s.muzzleFlash * 100)}%`,
    `抛壳 ${s.casings.length}`,
    status,
  ].join(' · ');
}

function drawStage(card: CardRef): void {
  const { canvas, id, feedback, layout } = card;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0e1a2e';
  ctx.fillRect(0, 0, w, h);

  // 网格
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.07)';
  ctx.lineWidth = 1;
  const step = w / 20;
  for (let x = 0; x <= w; x += step) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const model = WEAPON_MODELS[id];
  const live = feedback.update(0);
  // 手动后坐滑块：实时后坐归零时叠加静态后坐位姿，方便单独检查后坐行程
  const fireState: WeaponFireVisualState =
    view.recoil > 0.001 && live.recoil <= 0.001 ? { ...live, recoil: view.recoil } : live;

  if (view.ringDiameter > 0) {
    const r = (view.ringDiameter / 2) * layout.scale;
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(layout.cx, layout.cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  const angle = (view.rotationDeg * Math.PI) / 180;
  paintWeaponFire(ctx, id, fireState, {
    centerX: layout.cx,
    centerY: layout.cy,
    scale: layout.scale,
    rotation: angle,
  });

  if (view.guides) {
    const mp = weaponMuzzlePoint(model, fireState.recoil);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const mx = layout.cx + (mp.x * cos - mp.y * sin) * layout.scale;
    const my = layout.cy + (mp.x * sin + mp.y * cos) * layout.scale;

    // 枢轴十字
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(layout.cx - 9, layout.cy); ctx.lineTo(layout.cx + 9, layout.cy);
    ctx.moveTo(layout.cx, layout.cy - 9); ctx.lineTo(layout.cx, layout.cy + 9);
    ctx.stroke();

    // 炮口虚线标记 + 出膛点圈
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.5)';
    ctx.beginPath(); ctx.moveTo(layout.cx, layout.cy); ctx.lineTo(mx, my); ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(mx, my, 6, 0, Math.PI * 2); ctx.stroke();

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText('+X', w - 28, h - 12);
  }

  card.telemetry.textContent = formatTelemetry(live);
}

function redrawAll(): void {
  for (const card of cards) drawStage(card);
}

function buildCard(id: WeaponKind, index: number): CardRef {
  const spec: WeaponSpec = WEAPON_CATALOG[id];
  const model = WEAPON_MODELS[id];
  const maxDist = maxFlightDistance(spec);

  const card = document.createElement('article');
  card.className = 'weapon-card';
  card.dataset.weapon = id;

  const head = document.createElement('header');
  head.className = 'wc-head';
  head.innerHTML = `
    <div>
      <span class="wc-index">${String(index + 1).padStart(2, '0')}</span>
      <h3 class="wc-title">${spec.name}</h3>
    </div>
    <span class="wc-caliber">${spec.caliberMm} mm</span>
  `;

  const stage = document.createElement('div');
  stage.className = 'wc-stage';
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 500;
  canvas.className = 'wc-canvas';
  stage.append(canvas);

  const feature = document.createElement('p');
  feature.className = 'wc-feature';
  feature.textContent = model.feature;

  const telemetry = document.createElement('p');
  telemetry.className = 'wc-telemetry';
  telemetry.textContent = '开炮反馈 · 待机';

  const specs = document.createElement('dl');
  specs.className = 'wc-specs';
  const items: Array<[string, string]> = [
    ['伤害 / 穿深', `${spec.damage} / ${spec.penetration}`],
    ['弹匣 / 装填', `${spec.magazineSize} 发 · ${spec.reloadTime}s`],
    ['持续 DPS', weaponSustainedDps(spec).toFixed(1)],
    ['自重 / 惯量', `${spec.mass}t · ${spec.inertiaFactor}`],
    ['弹速 / 散布', `${spec.muzzleVelocity}格/s · ±${spec.spreadDeg}°`],
    ['后坐行程', `${model.recoilTravel} 母版px`],
  ];
  for (const [k, v] of items) {
    const cell = document.createElement('div');
    cell.className = 'wc-spec';
    cell.innerHTML = `<dt>${k}</dt><dd>${v}</dd>`;
    specs.append(cell);
  }

  const range = document.createElement('div');
  range.className = 'wc-range';
  const effPct = (spec.effectiveRange / maxDist) * 100;
  range.innerHTML = `
    <div class="wc-range-label">
      <span>直线射程标尺：实色 = 有效射程 ${spec.effectiveRange} 格（无衰减）</span>
      <span>极限 ${maxDist.toFixed(0)} 格</span>
    </div>
    <div class="wc-range-track">
      <i class="wc-range-eff" style="width:${effPct}%"></i>
      <i class="wc-range-rest" style="left:${effPct}%;width:${100 - effPct}%"></i>
    </div>
  `;

  card.append(head, stage, feature, telemetry, specs, range);
  return {
    id,
    canvas,
    element: card,
    telemetry,
    feedback: createFireFeedbackController(id),
    layout: computeLayout(model, canvas.width, canvas.height),
  };
}

for (const [i, id] of WEAPON_ORDER.entries()) {
  const ref = buildCard(id, i);
  cards.push(ref);
  grid.append(ref.element);
}

redrawAll();

const recoilInput = document.getElementById('ctrl-recoil') as HTMLInputElement;
const outRecoil = document.getElementById('out-recoil') as HTMLOutputElement;
recoilInput.addEventListener('input', () => {
  view.recoil = Number(recoilInput.value) / 100;
  outRecoil.textContent = `${recoilInput.value}%`;
  redrawAll();
});

const rotInput = document.getElementById('ctrl-rotation') as HTMLInputElement;
const outRot = document.getElementById('out-rotation') as HTMLOutputElement;
rotInput.addEventListener('input', () => {
  view.rotationDeg = Number(rotInput.value);
  outRot.textContent = `${rotInput.value}°`;
  redrawAll();
});

const ringSelect = document.getElementById('ctrl-ring') as HTMLSelectElement;
ringSelect.addEventListener('change', () => {
  view.ringDiameter = Number(ringSelect.value);
  redrawAll();
});

const guidesCheck = document.getElementById('ctrl-guides') as HTMLInputElement;
guidesCheck.addEventListener('change', () => {
  view.guides = guidesCheck.checked;
  redrawAll();
});

/* ───────────────────────── 开炮机械反馈演示 ───────────────────────── */

type DemoKind = 'fire' | 'reload';

interface DemoState {
  kind: DemoKind;
  elapsed: number;
  nextShot: Partial<Record<WeaponKind, number>>;
}

/** 机枪一次演示连射 8 发（覆盖拨弹轮步进、抛壳与身管热积累） */
const MACHINE_GUN_BURST = 8;
/** 击发演示在最长装填结束后多留的收尾时间（炮闩闭合、后坐回弹） */
const FIRE_DEMO_TAIL = 0.9;

let demo: DemoState | null = null;
let animating = false;
let lastFrame = 0;

const fireBtn = document.getElementById('btn-fire') as HTMLButtonElement;
const reloadBtn = document.getElementById('btn-reload') as HTMLButtonElement;

function shotTimes(id: WeaponKind): number[] {
  if (id === 'machine-gun') {
    const interval = WEAPON_CATALOG['machine-gun'].fireInterval;
    return Array.from({ length: MACHINE_GUN_BURST }, (_, i) => i * interval);
  }
  return [0];
}

function longestReloadTime(): number {
  let longest = 0;
  for (const id of WEAPON_ORDER) longest = Math.max(longest, WEAPON_CATALOG[id].reloadTime);
  return longest;
}

function advanceDemo(dt: number): void {
  if (!demo) return;
  demo.elapsed += dt;

  if (demo.kind === 'fire') {
    for (const card of cards) {
      const times = shotTimes(card.id);
      let idx = demo.nextShot[card.id] ?? 0;
      while (idx < times.length && demo.elapsed >= times[idx]) {
        card.feedback.onShot();
        idx += 1;
      }
      demo.nextShot[card.id] = idx;
    }
    if (demo.elapsed >= longestReloadTime() + FIRE_DEMO_TAIL) finishDemo();
  } else {
    let allDone = true;
    for (const card of cards) {
      const reloadTime = WEAPON_CATALOG[card.id].reloadTime;
      const p = Math.min(1, demo.elapsed / reloadTime);
      card.feedback.setReloadState({ active: p < 1, progress: p });
      if (p < 1) allDone = false;
    }
    if (allDone) {
      // 装填演示结束：交还内部管理，让炮闩/舱盖平滑闭合
      for (const card of cards) card.feedback.setReloadState(null);
      finishDemo();
    }
  }
}

function finishDemo(): void {
  demo = null;
  fireBtn.disabled = false;
  reloadBtn.disabled = false;
}

function frame(now: number): void {
  const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  advanceDemo(dt);
  for (const card of cards) card.feedback.update(dt);
  redrawAll();
  if (demo || cards.some((card) => !card.feedback.isSettled())) {
    requestAnimationFrame(frame);
  } else {
    animating = false;
    redrawAll();
  }
}

function ensureAnimating(): void {
  if (animating) return;
  animating = true;
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

function startDemo(kind: DemoKind): void {
  if (demo) return;
  for (const card of cards) card.feedback.setReloadState(null);
  demo = { kind, elapsed: 0, nextShot: {} };
  fireBtn.disabled = true;
  reloadBtn.disabled = true;
  ensureAnimating();
}

fireBtn.addEventListener('click', () => startDemo('fire'));
reloadBtn.addEventListener('click', () => startDemo('reload'));
