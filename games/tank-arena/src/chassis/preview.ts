import './preview.css';
import {
  CHASSIS_MODELS,
  CHASSIS_ORDER,
  CHASSIS_TEXTURE_META,
  paintChassis,
  paintTurretPlatform,
  type ChassisId,
  type ChassisModel,
} from './index';

const grid = document.getElementById('chassis-grid');

if (!grid) {
  throw new Error('找不到 #chassis-grid');
}

const state = {
  playing: true,
  speed: 1,
  mountType: 'universal',
  showTurrets: false,
  /** 统一行驶相位角（rad）：车轮按纯滚动 R·θ 位移，履带与主动轮同步转动 */
  phaseAngle: 0,
  /** 全部炮塔共用的转动平台绕自身回转中心的旋转角（rad）：独立图层，车体与核心不动 */
  platformAngle: 0,
  platformSpin: true,
};

interface CardView {
  model: ChassisModel;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

const views: CardView[] = [];

function drawCard(v: CardView): void {
  const px = v.canvas.width;
  const unit = px / CHASSIS_TEXTURE_META.masterSize;
  v.ctx.clearRect(0, 0, px, px);
  // 1. 车体层（不含转动平台）
  paintChassis(v.ctx, v.model.id, {
    centerX: px / 2,
    centerY: px / 2,
    scale: unit,
    wheelRotation: state.phaseAngle,
    mountType: state.mountType,
    includePlatform: false,
  });
  // 2. 全部炮塔共用的转动平台独立图层：绕自身回转中心旋转，车体与核心保持不动
  paintTurretPlatform(v.ctx, v.model.id, {
    centerX: px / 2,
    centerY: px / 2,
    scale: unit,
    platformRotation: state.platformAngle,
    mountType: state.mountType,
  });

  if (state.showTurrets) {
    const ctx = v.ctx;
    const pf = v.model.platform;
    const cosP = Math.cos(state.platformAngle);
    const sinP = Math.sin(state.platformAngle);
    for (const iface of v.model.interfaces) {
      // 所有炮塔都固定在共用转动平台上：只随平台绕平台中心整体回转，不再各自独立旋转
      const rx = iface.x - pf.x;
      const ry = iface.y - pf.y;
      const lx = pf.x + rx * cosP - ry * sinP;
      const ly = pf.y + rx * sinP + ry * cosP;
      const cx = (64 + lx) * unit;
      const cy = (64 + ly) * unit;
      const tr = iface.diameter * 0.41 * unit;
      const ang = state.platformAngle;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = iface.slotIndex === 0 ? 'rgba(30, 58, 95, 0.92)' : 'rgba(45, 58, 82, 0.92)';
      ctx.strokeStyle = iface.slotIndex === 0 ? '#38BDF8' : '#CBD5E1';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, tr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(tr * 0.4, 0); ctx.lineTo(tr * 1.65, 0); ctx.stroke();
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(4, 0); ctx.moveTo(0, -4); ctx.lineTo(0, 4); ctx.stroke();
      ctx.restore();
    }
  }
}

function redrawAll(): void {
  for (const v of views) drawCard(v);
}

function buildCard(model: ChassisModel, index: number): void {
  const px = CHASSIS_TEXTURE_META.masterSize * 4;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  canvas.className = 'chassis-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `${model.name}俯视贴图，含 ${model.interfaces.length} 个炮台接口`);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');

  const card = document.createElement('article');
  card.className = 'chassis-card';
  card.style.setProperty('--accent', model.accent);
  card.dataset.chassis = model.id;

  const head = document.createElement('header');
  head.className = 'card-head';
  head.innerHTML = `
    <div class="card-heading">
      <span class="card-index">${String(index + 1).padStart(2, '0')}</span>
      <span class="card-en">${model.nameEn}</span>
    </div>
    <span class="accent-chip"><i></i>${model.accentName} ${model.accent}</span>
  `;

  const stage = document.createElement('div');
  stage.className = 'card-stage';
  stage.innerHTML = `
    <span class="stage-corner tl" aria-hidden="true"></span>
    <span class="stage-corner tr" aria-hidden="true"></span>
    <span class="stage-corner bl" aria-hidden="true"></span>
    <span class="stage-corner br" aria-hidden="true"></span>
    <span class="stage-axis axis-x" aria-hidden="true">+X</span>
    <span class="stage-tag" aria-hidden="true">${model.interfaces.length === 1 ? '单主大接口' : '主副炮共平台'} · 全部炮塔随平台整体回转 · PEAK 0${model.peak.peakIndex}</span>
  `;
  stage.append(canvas);

  const titleRow = document.createElement('div');
  titleRow.className = 'card-title-row';
  const title = document.createElement('h3');
  title.className = 'card-title';
  title.textContent = model.name;
  const keywords = document.createElement('p');
  keywords.className = 'card-keywords';
  keywords.textContent = model.keywords.join(' · ');
  titleRow.append(title, keywords);

  const specs = document.createElement('dl');
  specs.className = 'card-specs';
  const mainIf = model.interfaces[0];
  const subIf = model.interfaces[1];
  const specItems: Array<[string, string]> = [
    ['甲板尺寸', `${model.size.length} × ${model.size.width}`],
    ['炮台接口数', `${model.interfaces.length} 个（${subIf ? '主大副小' : '单主大'}）`],
    [
      '接口直径',
      subIf
        ? `主 Ø${mainIf.diameter.toFixed(1)} / 副 Ø${subIf.diameter.toFixed(1)}`
        : `Ø${mainIf.diameter.toFixed(1)} · ${mainIf.bolts} 螺栓`,
    ],
    ['接口坐标', subIf ? `同 X=${mainIf.x.toFixed(1)} · Y=∓${Math.abs(mainIf.y).toFixed(1)}` : `(${mainIf.x.toFixed(1)}, 0)`],
    [
      '转动平台',
      `Ø${(model.platform.radius * 2).toFixed(1)} · 中心(${model.platform.x.toFixed(1)}, ${model.platform.y.toFixed(1)})`,
    ],
    ['平台图层', model.platform.armoredRim ? '全部炮塔共用 · 独立可回转 · 叠甲护环' : '全部炮塔共用 · 独立可回转'],
  ];
  for (const [label, value] of specItems) {
    const cell = document.createElement('div');
    cell.className = 'spec-cell';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    cell.append(dt, dd);
    specs.append(cell);
  }

  const foot = document.createElement('footer');
  foot.className = 'card-foot';
  foot.innerHTML = `
    <span><i class="foot-dot"></i>全部炮塔共用转动平台 + 座圈</span>
    <span>${model.wheels.length > 0 ? `${model.wheels.length} 轮纯滚动胎面` : '主动轮辐条 + 履带同步滚动'}</span>
    <span>车头 +X</span>
  `;

  card.append(head, stage, titleRow, specs, foot);
  views.push({ model, canvas, ctx });
  grid!.append(card);
}

for (const [index, id] of CHASSIS_ORDER.entries()) {
  const idValue: ChassisId = id;
  buildCard(CHASSIS_MODELS[idValue], index);
}
redrawAll();

const btnMotion = document.getElementById('btn-motion') as HTMLButtonElement;
btnMotion.addEventListener('click', () => {
  state.playing = !state.playing;
  btnMotion.textContent = state.playing ? '暂停轮胎转动演示' : '播放轮胎转动演示';
  btnMotion.classList.toggle('primary', state.playing);
});

const speedRange = document.getElementById('speed-range') as HTMLInputElement;
const speedOut = document.getElementById('speed-out') as HTMLOutputElement;
speedRange.addEventListener('input', () => {
  state.speed = Number(speedRange.value) / 100;
  speedOut.textContent = `${state.speed.toFixed(1)}×`;
});

const mountTypeSel = document.getElementById('mount-type') as HTMLSelectElement;
mountTypeSel.addEventListener('change', () => {
  state.mountType = mountTypeSel.value;
  redrawAll();
});

const chkTurrets = document.getElementById('chk-turrets') as HTMLInputElement;
chkTurrets.addEventListener('change', () => {
  state.showTurrets = chkTurrets.checked;
  redrawAll();
});

const platformRange = document.getElementById('platform-angle') as HTMLInputElement;
const platformOut = document.getElementById('platform-out') as HTMLOutputElement;
const chkPlatformSpin = document.getElementById('chk-platform-spin') as HTMLInputElement;
platformRange.addEventListener('input', () => {
  state.platformSpin = false;
  chkPlatformSpin.checked = false;
  state.platformAngle = (Number(platformRange.value) * Math.PI) / 180;
  platformOut.textContent = `${platformRange.value}°`;
  redrawAll();
});
chkPlatformSpin.addEventListener('change', () => {
  state.platformSpin = chkPlatformSpin.checked;
});

let lastT = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  if (state.playing) {
    state.phaseAngle = (state.phaseAngle + dt * 3.4 * state.speed) % (Math.PI * 2 * 40);
    if (state.platformSpin) {
      state.platformAngle = (state.platformAngle + dt * 0.7 * state.speed) % (Math.PI * 2);
      const deg = Math.round((state.platformAngle * 180) / Math.PI);
      platformRange.value = String(deg);
      platformOut.textContent = `${deg}°`;
    }
    redrawAll();
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
