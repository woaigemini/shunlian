import './lab.css';
import {
  TANK_COMBAT_DEMO_DURATION,
  TANK_COMBAT_DEMO_EVENTS,
  TANK_COMBAT_SAMPLE_RATE,
  TankCombatAudioPlayer,
  analyzeTankCombatAudio,
  renderTankBlastHitClip,
  renderTankExplosionClip,
  renderTankHitClip,
  resolveTankExplosionParams,
  type RenderedTankCombatAudio,
  type TankCombatDemoEvent,
} from '../tankCombatAudio';

const player = new TankCombatAudioPlayer();
const SR = TANK_COMBAT_SAMPLE_RATE;
const DPR = Math.min(2, window.devicePixelRatio || 1);

/* ───────────────────────── 卡片配置 ───────────────────────── */

type SliderMode = 'none' | 'damage' | 'coreEnergy';

interface CardConfig {
  id: string;
  title: string;
  accent: string;
  chip: string;
  role: string;
  spec: string;
  file: string;
  drivenBy: string;
  sliderMode: SliderMode;
  sliderDefault: number;
}

const CARDS: readonly CardConfig[] = [
  {
    id: 'hit-deflect',
    title: '未击穿 · 跳弹',
    accent: '#93C5FD',
    chip: '0 伤害 · 冷色',
    role: '未击穿 / 跳弹受击：陶瓷复合装甲高频脆点 + 高模态跳弹「锵—」+ 跳飞下滑音 + 二次碎片轻响。',
    spec: '冷色短促清亮：250Hz 以下低频占比不足 10%，1500Hz 以上高频能量过半，一听即知「没打穿」。',
    file: 'tank-hit-deflect.wav',
    drivenBy: 'hitTank（damage = 0）',
    sliderMode: 'none',
    sliderDefault: 0,
  },
  {
    id: 'hit-penetrate-light',
    title: '轻击穿 · 轻炮',
    accent: '#FBBF24',
    chip: '击穿 · 暖色',
    role: '轻炮击穿：破甲脆裂 + 车体舱腔闷击 + 射流噪声 + 2 颗装甲碎片。',
    spec: '击穿受击时长随伤害线性增长：0.65s（0 伤害）→ 1.1s（重炮 520 伤害）；伤害越高低频占比与碎片越多。',
    file: 'tank-hit-penetrate-light.wav',
    drivenBy: 'hitTank（damage > 0）',
    sliderMode: 'damage',
    sliderDefault: 95,
  },
  {
    id: 'hit-penetrate-heavy',
    title: '重击穿 · 重炮',
    accent: '#FB923C',
    chip: '击穿 · 重炮',
    role: '重炮击穿：深潜低频闷爆 + 车体深共鸣 + 结构应力呻吟 + 4 颗装甲碎片与金属余振。',
    spec: '重炮（520 伤害）触发 heavy 分支：额外 62→24Hz 车体深共鸣、120Hz 结构刮擦与 92/184Hz 模态余振。',
    file: 'tank-hit-penetrate-heavy.wav',
    drivenBy: 'hitTank（重炮击穿）',
    sliderMode: 'damage',
    sliderDefault: 460,
  },
  {
    id: 'hit-blast',
    title: '殉爆冲击波',
    accent: '#F97316',
    chip: 'blastHit · 范围伤害',
    role: '邻近坦克核心殉爆的冲击波拍击车体：低频闷击 + 薄板模态震颤 + 左右去相关气浪 + 零件散落。',
    spec: '等功率声像 ±0.62 立体声气浪，立体声相关度 < 0.95；无弹头破甲脆裂，只有被爆风拍中的闷响。',
    file: 'tank-hit-blast.wav',
    drivenBy: 'blastHit（殉爆范围伤害）',
    sliderMode: 'damage',
    sliderDefault: 180,
  },
  {
    id: 'explosion-light',
    title: '轻坦核心殉爆',
    accent: '#FDBA74',
    chip: '2 次二次殉爆',
    role: '轻坦核心殉爆：起爆脆裂 → 主爆轰 → 2 次弹药二次殉爆 → 残骸碎片 → 烟尘尾音。',
    spec: '强度取自核心能量 E = 20 + 80x：E 30 对应轻坦，时长 2.40s，2 次二次殉爆；能量越高低频越厚、尾音越长。',
    file: 'tank-explosion-light.wav',
    drivenBy: 'explode（coreEnergy 30）',
    sliderMode: 'coreEnergy',
    sliderDefault: 30,
  },
  {
    id: 'explosion-heavy',
    title: '重坦核心殉爆',
    accent: '#FB7185',
    chip: '4 次二次殉爆',
    role: '重坦核心殉爆：更深主爆轰 + 4 次弹药二次殉爆 + 密集残骸碎片 + 更长低频烟尘尾音。',
    spec: 'E 100 对应重坦，时长 3.10s，4 次二次殉爆；主爆轰 74→20Hz，尾音由 64Hz 余震与 44→21Hz 次低频托底。',
    file: 'tank-explosion-heavy.wav',
    drivenBy: 'explode（coreEnergy 100）',
    sliderMode: 'coreEnergy',
    sliderDefault: 100,
  },
];

/* ───────────────────────── 波形绘制 ───────────────────────── */

const WAVE_W = 460;
const WAVE_H = 150;

interface WavePeaks {
  min: Float32Array;
  max: Float32Array;
}

function computePeaks(clip: RenderedTankCombatAudio, width: number): WavePeaks {
  const min = new Float32Array(width);
  const max = new Float32Array(width);
  const n = clip.left.length;
  for (let x = 0; x < width; x++) {
    const i0 = Math.floor((x / width) * n);
    const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / width) * n));
    let lo = 0;
    let hi = 0;
    for (let i = i0; i < i1 && i < n; i++) {
      const v = (clip.left[i] + clip.right[i]) * 0.5;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}

interface CardRuntime {
  cfg: CardConfig;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  subEl: HTMLElement;
  chipEl: HTMLElement;
  pill: HTMLElement;
  pillText: HTMLElement;
  meterVals: HTMLElement[];
  meterFills: HTMLElement[];
  slider?: HTMLInputElement;
  sliderVal?: HTMLElement;
  playBtn: HTMLButtonElement;
  sliderValue: number;
  clip: RenderedTankCombatAudio;
  stats: ReturnType<typeof analyzeTankCombatAudio>;
  peaks: WavePeaks;
  playStart: number | null;
  duration: number;
}

function renderCardClip(rt: CardRuntime): RenderedTankCombatAudio {
  const v = rt.sliderValue;
  switch (rt.cfg.id) {
    case 'hit-deflect':
      return renderTankHitClip({ penetrating: false, sampleRate: SR });
    case 'hit-penetrate-light':
    case 'hit-penetrate-heavy':
      return renderTankHitClip({ penetrating: true, damage: v, sampleRate: SR });
    case 'hit-blast':
      return renderTankBlastHitClip({ damage: v, sampleRate: SR });
    case 'explosion-light':
    case 'explosion-heavy':
      return renderTankExplosionClip({ coreEnergy: v, sampleRate: SR });
    default:
      throw new Error(`未知卡片: ${rt.cfg.id}`);
  }
}

function drawWave(rt: CardRuntime, now: number): void {
  const ctx = rt.ctx;
  const W = WAVE_W;
  const H = WAVE_H;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, W, H);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1528');
  bg.addColorStop(1, '#081020');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = 'rgba(148,163,184,0.10)';
  ctx.lineWidth = 1;
  for (let gx = 46; gx < W; gx += 46) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, H);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(0, H / 2 + 0.5);
  ctx.lineTo(W, H / 2 + 0.5);
  ctx.stroke();

  const mid = H / 2 + 2;
  const amp = H / 2 - 20;
  ctx.fillStyle = rt.cfg.accent;
  ctx.globalAlpha = 0.84;
  for (let x = 0; x < W; x++) {
    const y0 = mid - rt.peaks.max[x] * amp;
    const y1 = mid - rt.peaks.min[x] * amp;
    ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  ctx.globalAlpha = 1;

  // 殉爆卡片：标出弹药二次殉爆落点
  if (rt.cfg.sliderMode === 'coreEnergy') {
    const p = resolveTankExplosionParams({ coreEnergy: rt.sliderValue });
    const times = [0.26, 0.52, 0.86, 1.24];
    const scale = 0.86 + 0.22 * p.intensity;
    ctx.strokeStyle = 'rgba(251,146,60,0.5)';
    ctx.setLineDash([2, 3]);
    for (let i = 0; i < p.cookoffCount; i++) {
      const tx = ((times[i] * scale) / rt.clip.duration) * W;
      ctx.beginPath();
      ctx.moveTo(tx, 12);
      ctx.lineTo(tx, H - 18);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // 播放进度与游标
  if (rt.playStart !== null) {
    const elapsed = (now - rt.playStart) / 1000;
    const prog = Math.max(0, Math.min(1, elapsed / rt.duration));
    const px = prog * W;
    ctx.fillStyle = 'rgba(56,189,248,0.12)';
    ctx.fillRect(0, 0, px, H);
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, H);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(143,160,186,0.85)';
  ctx.font = '9px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('0.00s', 6, H - 6);
  ctx.textAlign = 'right';
  ctx.fillText(`${rt.clip.duration.toFixed(2)}s`, W - 6, H - 6);
}

function setMeter(rt: CardRuntime, idx: number, text: string, ratio: number): void {
  rt.meterVals[idx].textContent = text;
  rt.meterFills[idx].style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function refreshCardData(rt: CardRuntime): void {
  rt.clip = renderCardClip(rt);
  rt.stats = analyzeTankCombatAudio(rt.clip);
  rt.peaks = computePeaks(rt.clip, WAVE_W);
  rt.duration = rt.clip.duration;
  const dur = rt.clip.duration;

  switch (rt.cfg.id) {
    case 'hit-deflect':
      rt.subEl.textContent = `HIT-DEFLECT · ${dur.toFixed(2)}s`;
      break;
    case 'hit-penetrate-light':
    case 'hit-penetrate-heavy':
      rt.subEl.textContent = `HIT-PENETRATE · ${dur.toFixed(2)}s`;
      rt.chipEl.textContent = `伤害 ${rt.sliderValue} · 击穿`;
      break;
    case 'hit-blast':
      rt.subEl.textContent = `HIT-BLAST · ${dur.toFixed(2)}s`;
      rt.chipEl.textContent = `伤害 ${rt.sliderValue} · 冲击波`;
      break;
    case 'explosion-light':
    case 'explosion-heavy': {
      const p = resolveTankExplosionParams({ coreEnergy: rt.sliderValue });
      rt.subEl.textContent = `EXPLOSION · E ${rt.sliderValue} · ${dur.toFixed(2)}s`;
      rt.chipEl.textContent = `${p.cookoffCount} 次二次殉爆`;
      break;
    }
  }

  if (rt.sliderVal) {
    rt.sliderVal.textContent =
      rt.cfg.sliderMode === 'coreEnergy' ? `E ${rt.sliderValue}` : `${rt.sliderValue}`;
  }
  setMeter(rt, 0, `${dur.toFixed(2)}s`, dur / 3.1);
  setMeter(rt, 1, `${Math.round(rt.stats.lowRatio * 100)}%`, rt.stats.lowRatio);
  setMeter(rt, 2, `${Math.round(rt.stats.highRatio * 100)}%`, rt.stats.highRatio);
}

function buildCard(cfg: CardConfig): CardRuntime {
  const el = document.createElement('article');
  el.className = 'card';
  el.style.setProperty('--accent', cfg.accent);

  const sliderHtml =
    cfg.sliderMode === 'none'
      ? ''
      : `<div class="slider-rows">
           <div class="slider-row">
             <span>${cfg.sliderMode === 'coreEnergy' ? '核心能量 E' : '受击伤害'}</span>
             <input class="slider" type="range" min="${cfg.sliderMode === 'coreEnergy' ? 20 : 20}" max="${cfg.sliderMode === 'coreEnergy' ? 100 : 520}" step="${cfg.sliderMode === 'coreEnergy' ? 1 : 5}" value="${cfg.sliderDefault}" aria-label="${cfg.sliderMode === 'coreEnergy' ? '核心能量' : '受击伤害'}" />
             <span class="slider-val">${cfg.sliderMode === 'coreEnergy' ? `E ${cfg.sliderDefault}` : `${cfg.sliderDefault}`}</span>
           </div>
         </div>`;

  el.innerHTML = `
    <div class="card-head">
      <div class="card-title-wrap">
        <h3 class="card-title">${cfg.title}</h3>
        <span class="card-sub">—</span>
      </div>
      <span class="accent-chip"><i></i><span>${cfg.chip}</span></span>
    </div>
    <p class="role-line">${cfg.role}</p>
    <div class="stage wave-stage">
      <canvas></canvas>
      <span class="stage-pill"><i></i><span>待机</span></span>
      <span class="stage-ammo">${cfg.file}</span>
    </div>
    <div class="meters">
      <div class="meter"><div class="meter-label"><span>时长</span><span class="m-val">—</span></div><div class="meter-track"><div class="meter-fill"></div></div></div>
      <div class="meter"><div class="meter-label"><span>低频 &lt;250Hz</span><span class="m-val">—</span></div><div class="meter-track"><div class="meter-fill"></div></div></div>
      <div class="meter"><div class="meter-label"><span>高频 &gt;1.5kHz</span><span class="m-val">—</span></div><div class="meter-track"><div class="meter-fill"></div></div></div>
    </div>
    <div class="controls">
      <div class="btn-row"><button type="button" class="btn btn-primary play-btn">▶ 试听</button></div>
    </div>
    ${sliderHtml}
    <div class="spec-box">${cfg.spec}</div>
    <div class="card-foot"><span>${cfg.drivenBy}</span><span>${cfg.file}</span></div>
  `;

  const canvas = el.querySelector('canvas') as HTMLCanvasElement;
  canvas.width = WAVE_W * DPR;
  canvas.height = WAVE_H * DPR;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建波形画布上下文');

  const slider = el.querySelector<HTMLInputElement>('.slider') ?? undefined;
  const initialClip = renderTankHitClip({ sampleRate: SR });
  const rt: CardRuntime = {
    cfg,
    el,
    canvas,
    ctx,
    subEl: el.querySelector('.card-sub') as HTMLElement,
    chipEl: el.querySelector('.accent-chip span') as HTMLElement,
    pill: el.querySelector('.stage-pill') as HTMLElement,
    pillText: el.querySelector('.stage-pill span') as HTMLElement,
    meterVals: Array.from(el.querySelectorAll<HTMLElement>('.m-val')),
    meterFills: Array.from(el.querySelectorAll<HTMLElement>('.meter-fill')),
    slider,
    sliderVal: el.querySelector<HTMLElement>('.slider-val') ?? undefined,
    playBtn: el.querySelector('.play-btn') as HTMLButtonElement,
    sliderValue: cfg.sliderDefault,
    clip: initialClip,
    stats: analyzeTankCombatAudio(initialClip),
    peaks: computePeaks(initialClip, WAVE_W),
    playStart: null,
    duration: 0,
  };

  rt.playBtn.addEventListener('click', () => {
    void playCard(rt);
  });
  slider?.addEventListener('input', () => {
    rt.sliderValue = Number(slider.value);
    refreshCardData(rt);
    drawWave(rt, performance.now());
  });

  refreshCardData(rt);
  return rt;
}

/* ───────────────────────── 播放 ───────────────────────── */

async function unlockPlayer(): Promise<void> {
  try {
    await player.unlock();
  } catch {
    // 浏览器拒绝音频时静默降级
  }
}

async function playCard(rt: CardRuntime): Promise<void> {
  await unlockPlayer();
  if (!player.isRunning) return;
  const v = rt.sliderValue;
  switch (rt.cfg.id) {
    case 'hit-deflect':
      player.playHit({ penetrating: false }, 0.92);
      break;
    case 'hit-penetrate-light':
    case 'hit-penetrate-heavy':
      player.playHit({ penetrating: true, damage: v }, 0.92);
      break;
    case 'hit-blast':
      player.playBlastHit({ damage: v }, 0.9);
      break;
    case 'explosion-light':
    case 'explosion-heavy':
      player.playExplosion({ coreEnergy: v }, 0.95);
      break;
  }
  rt.playStart = performance.now();
  rt.duration = rt.clip.duration;
  rt.el.classList.add('is-demo-active');
}

/* ───────────────────────── 全流程演示 ───────────────────────── */

const DEMO_W = 460;
const DEMO_H = 264;

const DEMO_DETAILS: Record<TankCombatDemoEvent['kind'], string> = {
  'hit-deflect': '未击穿 · 跳弹（0 伤害）：冷色高模态跳弹「锵—」+ 跳飞下滑音 + 二次碎片轻响',
  'hit-penetrate-light': '轻炮击穿 -95：破甲脆裂 + 车体舱腔闷击 + 射流噪声 + 2 颗装甲碎片',
  'hit-blast': '殉爆冲击波 -180：低频拍击 + 薄板模态震颤 + 立体声气浪 + 零件散落',
  'hit-penetrate-heavy': '重炮击穿 -460：深潜低频闷爆 + 车体深共鸣 + 结构应力呻吟 + 4 颗碎片',
  'explosion-heavy': '重坦核心殉爆（E 100）：起爆脆裂 → 主爆轰 → 4 次弹药二次殉爆 → 残骸碎片 → 烟尘尾音',
};

const DEMO_CARD_ID: Record<TankCombatDemoEvent['kind'], string> = {
  'hit-deflect': 'hit-deflect',
  'hit-penetrate-light': 'hit-penetrate-light',
  'hit-penetrate-heavy': 'hit-penetrate-heavy',
  'hit-blast': 'hit-blast',
  'explosion-heavy': 'explosion-heavy',
};

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

/** 顶视坦克：履带 + 切角车体 + 座圈 + 炮塔 + 炮管；destroyed 时叠加焦黑覆盖 */
function drawTankTop(ctx: CanvasRenderingContext2D, cx: number, cy: number, wreck: number, destroyed: boolean): void {
  ctx.save();
  ctx.translate(cx, cy);
  // 地面阴影
  ctx.fillStyle = 'rgba(3,8,18,0.55)';
  ctx.beginPath();
  ctx.ellipse(0, 8, 82, 54, 0, 0, Math.PI * 2);
  ctx.fill();

  // 履带
  ctx.fillStyle = '#0B1424';
  roundRectPath(ctx, -72, -48, 144, 20, 5);
  ctx.fill();
  roundRectPath(ctx, -72, 28, 144, 20, 5);
  ctx.fill();
  ctx.fillStyle = 'rgba(148,163,184,0.35)';
  for (let i = -64; i <= 64; i += 12) {
    ctx.fillRect(i, -46, 3, 16);
    ctx.fillRect(i, 30, 3, 16);
  }

  // 车体
  ctx.fillStyle = '#1B2940';
  ctx.strokeStyle = '#07101E';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-62, -30);
  ctx.lineTo(44, -30);
  ctx.lineTo(66, -12);
  ctx.lineTo(66, 12);
  ctx.lineTo(44, 30);
  ctx.lineTo(-62, 30);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 车体高光板
  ctx.fillStyle = '#2E4364';
  roundRectPath(ctx, -52, -24, 92, 12, 4);
  ctx.fill();
  // 装甲板缝
  ctx.strokeStyle = 'rgba(7,16,30,0.8)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-20, -28);
  ctx.lineTo(-20, 28);
  ctx.moveTo(20, -28);
  ctx.lineTo(20, 28);
  ctx.stroke();

  // 炮塔座圈
  ctx.fillStyle = '#0B1424';
  ctx.beginPath();
  ctx.arc(0, 0, 27, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = destroyed ? '#475569' : '#38BDF8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 25, 0, Math.PI * 2);
  ctx.stroke();

  // 炮塔与炮管（被毁后炮塔偏移）
  ctx.save();
  if (destroyed) {
    ctx.rotate(0.24 * wreck);
    ctx.translate(6 * wreck, -5 * wreck);
  }
  ctx.fillStyle = '#C7D3E4';
  ctx.strokeStyle = '#07101E';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 19, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#46618A';
  roundRectPath(ctx, 14, -5, 62, 10, 3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0B1424';
  roundRectPath(ctx, 70, -7, 10, 14, 2);
  ctx.fill();
  ctx.fillStyle = '#8EA0BA';
  ctx.beginPath();
  ctx.arc(-4, -2, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0B1424';
  ctx.beginPath();
  ctx.arc(-4, -2, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 焦黑覆盖
  if (destroyed) {
    ctx.globalAlpha = 0.72 * wreck;
    ctx.fillStyle = '#120E0D';
    ctx.beginPath();
    ctx.ellipse(0, 0, 76, 52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawDemoStage(ctx: CanvasRenderingContext2D, elapsed: number | null): void {
  const t = elapsed ?? 0;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.clearRect(0, 0, DEMO_W, DEMO_H);

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, DEMO_H);
  bg.addColorStop(0, '#0b1528');
  bg.addColorStop(1, '#081020');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, DEMO_W, DEMO_H);
  ctx.fillStyle = 'rgba(148,163,184,0.10)';
  for (let gx = 14; gx < DEMO_W; gx += 22) {
    for (let gy = 14; gy < DEMO_H; gy += 22) ctx.fillRect(gx, gy, 1.4, 1.4);
  }

  const cx = 214;
  const cy = 148;
  const expEvent = TANK_COMBAT_DEMO_EVENTS.find((e) => e.kind === 'explosion-heavy');
  const expT = expEvent?.t ?? 2.3;
  const expAge = elapsed !== null ? elapsed - expT : -1;
  const destroyed = expAge >= 0;

  // 震屏
  let shakeX = 0;
  let shakeY = 0;
  if (elapsed !== null) {
    for (const ev of TANK_COMBAT_DEMO_EVENTS) {
      if (ev.kind === 'explosion-heavy') continue;
      const age = elapsed - ev.t;
      if (age < 0 || age > 0.6) continue;
      const base =
        ev.kind === 'hit-penetrate-heavy'
          ? 5.5
          : ev.kind === 'hit-blast'
            ? 6.5
            : ev.kind === 'hit-penetrate-light'
              ? 2.6
              : 1.2;
      const amp = base * Math.exp(-age * 9);
      shakeX += Math.sin(t * 97 + ev.t * 30) * amp;
      shakeY += Math.cos(t * 83 + ev.t * 20) * amp * 0.8;
    }
    if (expAge >= 0 && expAge < 1.4) {
      const amp = 8 * Math.exp(-expAge * 2.6);
      shakeX += Math.sin(t * 113) * amp;
      shakeY += Math.cos(t * 91) * amp * 0.8;
    }
  }

  // 焦痕
  if (destroyed) {
    const r = 34 + 58 * Math.min(1, expAge / 0.5);
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, 'rgba(18,14,13,0.85)');
    g.addColorStop(0.6, 'rgba(18,14,13,0.45)');
    g.addColorStop(1, 'rgba(18,14,13,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 冲击波（坦克背后）
  if (elapsed !== null) {
    for (const ev of TANK_COMBAT_DEMO_EVENTS) {
      if (ev.kind !== 'hit-blast') continue;
      const age = elapsed - ev.t;
      if (age < 0 || age > 1.0) continue;
      const rr = 18 + age * 190;
      ctx.strokeStyle = `rgba(251,146,60,${(1 - age) * 0.55})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx - 42, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (expAge >= 0) {
      for (let k = 0; k < 2; k++) {
        const a = expAge - k * 0.12;
        if (a < 0 || a > 1.0) continue;
        const rr = 20 + a * 175;
        ctx.strokeStyle = k === 0 ? `rgba(254,240,138,${(1 - a) * 0.75})` : `rgba(251,113,133,${(1 - a) * 0.55})`;
        ctx.lineWidth = k === 0 ? 3.5 : 2;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // 坦克本体
  ctx.save();
  ctx.translate(shakeX, shakeY);
  drawTankTop(ctx, cx, cy, destroyed ? Math.min(1, expAge / 0.25) : 0, destroyed);
  ctx.restore();

  // 受击闪光（坦克之上）
  if (elapsed !== null) {
    for (const ev of TANK_COMBAT_DEMO_EVENTS) {
      if (ev.kind === 'explosion-heavy') continue;
      const age = elapsed - ev.t;
      if (age < 0 || age > 0.5) continue;
      const warm = ev.kind !== 'hit-deflect';
      const ix = ev.kind === 'hit-blast' ? cx - 66 : cx + 70;
      const iy = ev.kind === 'hit-blast' ? cy - 6 : cy - 22;
      const k = 1 - age / 0.5;
      const color = warm ? '#FB923C' : '#93C5FD';
      const hot = warm ? '#FEF9C3' : '#E0F2FE';
      const spikes = ev.kind === 'hit-penetrate-heavy' ? 10 : ev.kind === 'hit-penetrate-light' ? 8 : 6;
      ctx.save();
      ctx.globalAlpha = k;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      for (let i = 0; i < spikes; i++) {
        const ang = (i / spikes) * Math.PI * 2 + ev.t * 3;
        const r0 = 5 + age * 26;
        const r1 = r0 + (warm ? 18 : 12) * k;
        ctx.beginPath();
        ctx.moveTo(ix + Math.cos(ang) * r0, iy + Math.sin(ang) * r0);
        ctx.lineTo(ix + Math.cos(ang) * r1, iy + Math.sin(ang) * r1);
        ctx.stroke();
      }
      ctx.fillStyle = hot;
      ctx.beginPath();
      ctx.arc(ix, iy, 6 + 8 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ix, iy, 8 + age * 54, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 殉爆火球 / 碎片 / 烟尘
    if (expAge >= 0) {
      const fire = Math.min(1, expAge / 0.85);
      if (fire < 1) {
        const fr = 16 + 62 * Math.pow(fire, 0.55);
        const alpha = 1 - fire;
        const layers: Array<[number, string]> = [
          [fr, `rgba(249,115,22,${0.75 * alpha})`],
          [fr * 0.72, `rgba(251,191,36,${0.85 * alpha})`],
          [fr * 0.42, `rgba(254,249,195,${0.95 * alpha})`],
        ];
        for (const [r, c] of layers) {
          ctx.fillStyle = c;
          ctx.beginPath();
          for (let i = 0; i <= 24; i++) {
            const ang = (i / 24) * Math.PI * 2;
            const wob = 0.82 + 0.18 * Math.sin(ang * 5 + expAge * 14);
            const rr = r * wob;
            const px = cx + Math.cos(ang) * rr;
            const py = cy + Math.sin(ang) * rr;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = `rgba(199,211,228,${alpha * 0.9})`;
        ctx.lineWidth = 2;
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * Math.PI * 2 + 0.3;
          const d0 = 14 + expAge * (90 + i * 8);
          const d1 = d0 + 10;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * d0, cy + Math.sin(ang) * d0);
          ctx.lineTo(cx + Math.cos(ang) * d1, cy + Math.sin(ang) * d1);
          ctx.stroke();
        }
      }
      if (expAge > 0.3) {
        const smoke = Math.min(1, (expAge - 0.3) / 1.8);
        for (let i = 0; i < 5; i++) {
          const ang = (i / 5) * Math.PI * 2 + 0.5;
          const rr = 18 + smoke * 44 + i * 4;
          const px = cx + Math.cos(ang) * rr * 0.7;
          const py = cy + Math.sin(ang) * rr * 0.6 - smoke * 26;
          const rad = 16 + smoke * 20;
          const sg = ctx.createRadialGradient(px, py, 2, px, py, rad);
          sg.addColorStop(0, `rgba(51,65,85,${0.4 * (1 - smoke * 0.6)})`);
          sg.addColorStop(1, 'rgba(51,65,85,0)');
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // HP 条
  let hp = 1000;
  if (elapsed !== null) {
    if (elapsed >= 0.42) hp -= 95;
    if (elapsed >= 0.88) hp -= 180;
    if (elapsed >= 1.42) hp -= 460;
    if (destroyed) hp = 0;
    hp = Math.max(0, hp);
  }
  const barW = 190;
  const barX = (DEMO_W - barW) / 2;
  const barY = 28;
  ctx.fillStyle = 'rgba(7,12,23,0.75)';
  ctx.fillRect(barX - 2, barY - 2, barW + 4, 10);
  ctx.fillStyle = 'rgba(148,163,184,0.22)';
  ctx.fillRect(barX, barY, barW, 6);
  const ratio = hp / 1000;
  ctx.fillStyle = ratio > 0.5 ? '#34d399' : ratio > 0.25 ? '#fbbf24' : '#fb7185';
  ctx.fillRect(barX, barY, barW * ratio, 6);
  ctx.fillStyle = 'rgba(232,239,250,0.85)';
  ctx.font = '10px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`目标 HP ${Math.round(hp)} / 1000`, DEMO_W / 2, barY - 7);

  // 状态文字
  ctx.textAlign = 'left';
  ctx.font = '10.5px "Cascadia Code", Consolas, monospace';
  ctx.fillStyle = 'rgba(148,163,184,0.7)';
  const label =
    elapsed === null
      ? '待机 · 点击卡片试听或启动全流程试听'
      : destroyed
        ? '核心殉爆 · 目标已击毁'
        : '交火中 · 目标：我方重坦（参考 HP 1000）';
  ctx.fillText(label, 14, DEMO_H - 12);
  ctx.textAlign = 'right';
  ctx.fillText('精密沙盘 · TANK COMBAT', DEMO_W - 14, DEMO_H - 12);
}

/* ───────────────────────── 页面装配 ───────────────────────── */

const grid = document.getElementById('combat-grid') as HTMLElement | null;
const cards: CardRuntime[] = [];
if (grid) {
  for (const cfg of CARDS) {
    const rt = buildCard(cfg);
    cards.push(rt);
    grid.append(rt.el);
  }
}

const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;
const volumeVal = document.getElementById('volume-val');
const allDemoBtn = document.getElementById('all-demo-btn') as HTMLButtonElement | null;
const stopAllBtn = document.getElementById('stop-all-btn') as HTMLButtonElement | null;

const demoBanner = document.getElementById('demo-banner');
const demoTimeEl = document.getElementById('demo-time');
const demoLabelEl = document.getElementById('demo-label');
const demoDetailEl = document.getElementById('demo-detail');
const demoStepsEl = document.getElementById('demo-steps');
const demoCanvas = document.getElementById('demo-canvas') as HTMLCanvasElement | null;
const demoCtx = demoCanvas ? demoCanvas.getContext('2d') : null;
if (demoCanvas) {
  demoCanvas.width = DEMO_W * DPR;
  demoCanvas.height = DEMO_H * DPR;
}

const demo = { active: false, startPerf: 0, nextEvent: 0 };
const demoStepChips: Array<{ t: number; el: HTMLElement }> = [];
if (demoStepsEl) {
  for (const ev of TANK_COMBAT_DEMO_EVENTS) {
    const chip = document.createElement('span');
    chip.className = 'demo-step';
    chip.textContent = `${ev.t.toFixed(1)}s ${ev.label}`;
    demoStepsEl.append(chip);
    demoStepChips.push({ t: ev.t, el: chip });
  }
}

function triggerDemoEvent(ev: TankCombatDemoEvent): void {
  switch (ev.kind) {
    case 'hit-deflect':
      player.playHit({ penetrating: false }, ev.gain);
      break;
    case 'hit-penetrate-light':
      player.playHit({ penetrating: true, damage: 95 }, ev.gain);
      break;
    case 'hit-penetrate-heavy':
      player.playHit({ penetrating: true, damage: 460 }, ev.gain);
      break;
    case 'hit-blast':
      player.playBlastHit({ damage: 180 }, ev.gain);
      break;
    case 'explosion-heavy':
      player.playExplosion({ coreEnergy: 100 }, ev.gain);
      break;
  }
}

function stopDemo(manual: boolean): void {
  if (!demo.active) return;
  demo.active = false;
  demoBanner?.classList.remove('is-on');
  allDemoBtn?.classList.remove('is-playing');
  if (allDemoBtn) allDemoBtn.textContent = '▶ 全流程试听（跳弹→轻击穿→冲击波→重击穿→殉爆）';
  for (const chip of demoStepChips) chip.el.classList.remove('is-done', 'is-now');
  for (const rt of cards) rt.el.classList.remove('is-demo-active');
  if (manual) player.stopAll();
}

async function startDemo(): Promise<void> {
  await unlockPlayer();
  player.stopAll();
  for (const rt of cards) {
    rt.playStart = null;
    rt.el.classList.remove('is-demo-active');
    rt.pill.classList.remove('is-live');
    rt.pillText.textContent = '待机';
  }
  demo.active = true;
  demo.startPerf = performance.now();
  demo.nextEvent = 0;
  demoBanner?.classList.add('is-on');
  allDemoBtn?.classList.add('is-playing');
  if (allDemoBtn) allDemoBtn.textContent = '⏹ 停止演示';
}

function updateDemoView(t: number): void {
  if (demoTimeEl) demoTimeEl.textContent = `${t.toFixed(1)}s / ${TANK_COMBAT_DEMO_DURATION.toFixed(1)}s`;

  let latestIdx = -1;
  for (let i = 0; i < TANK_COMBAT_DEMO_EVENTS.length; i++) {
    if (TANK_COMBAT_DEMO_EVENTS[i].t <= t + 1e-6) latestIdx = i;
  }
  const latest = latestIdx >= 0 ? TANK_COMBAT_DEMO_EVENTS[latestIdx] : null;
  if (demoLabelEl) demoLabelEl.textContent = latest ? latest.label : '准备';
  if (demoDetailEl) demoDetailEl.textContent = latest ? DEMO_DETAILS[latest.kind] : '—';

  for (const chip of demoStepChips) {
    chip.el.classList.toggle('is-done', chip.t <= t + 1e-6);
    chip.el.classList.toggle('is-now', latest !== null && Math.abs(chip.t - latest.t) < 1e-6);
  }
  const activeId = latest ? DEMO_CARD_ID[latest.kind] : '';
  for (const rt of cards) {
    rt.el.classList.toggle('is-demo-active', rt.cfg.id === activeId);
  }
}

/* ───────────────────────── 事件绑定 ───────────────────────── */

if (volumeSlider) {
  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    if (volumeVal) volumeVal.textContent = `${Math.round(v * 100)}%`;
    player.setMasterVolume(v);
  });
}

allDemoBtn?.addEventListener('click', () => {
  void (async () => {
    if (demo.active) {
      stopDemo(true);
    } else {
      await startDemo();
    }
  })();
});

stopAllBtn?.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    stopDemo(true);
    for (const rt of cards) {
      rt.playStart = null;
      rt.el.classList.remove('is-demo-active');
      rt.pill.classList.remove('is-live');
      rt.pillText.textContent = '待机';
      drawWave(rt, performance.now());
    }
    player.stopAll();
  })();
});

/* ───────────────────────── 主循环 ───────────────────────── */

function frame(now: number): void {
  if (demo.active) {
    const t = (now - demo.startPerf) / 1000;
    while (demo.nextEvent < TANK_COMBAT_DEMO_EVENTS.length && TANK_COMBAT_DEMO_EVENTS[demo.nextEvent].t <= t) {
      triggerDemoEvent(TANK_COMBAT_DEMO_EVENTS[demo.nextEvent]);
      demo.nextEvent++;
    }
    if (t >= TANK_COMBAT_DEMO_DURATION) {
      updateDemoView(TANK_COMBAT_DEMO_DURATION);
      if (demoCtx) drawDemoStage(demoCtx, TANK_COMBAT_DEMO_DURATION);
      stopDemo(false);
    } else {
      updateDemoView(t);
      if (demoCtx) drawDemoStage(demoCtx, t);
    }
  } else if (demoCtx) {
    drawDemoStage(demoCtx, null);
  }

  for (const rt of cards) {
    if (rt.playStart !== null) {
      const elapsed = (now - rt.playStart) / 1000;
      if (elapsed >= rt.duration) {
        rt.playStart = null;
        rt.el.classList.remove('is-demo-active');
        rt.pill.classList.remove('is-live');
        rt.pillText.textContent = '待机';
        drawWave(rt, now);
        continue;
      }
      rt.pill.classList.add('is-live');
      rt.pillText.textContent = `播放中 ${elapsed.toFixed(2)}s / ${rt.duration.toFixed(2)}s`;
      drawWave(rt, now);
    }
  }

  requestAnimationFrame(frame);
}

for (const rt of cards) drawWave(rt, performance.now());
if (demoCtx) drawDemoStage(demoCtx, null);
requestAnimationFrame(frame);
