import './lab.css';
import {
  BASE_DEFENSE_ACOUSTICS,
  baseTurretSpecOfRole,
  baseWallMaterialSpec,
  classifyBaseHitAudio,
  classifyBaseTurretHitAudio,
  classifyBaseWallHitAudio,
  type BaseTurretRole,
  type BaseWallMaterial,
} from '../baseAudio/baseAudio';
import { BaseDefenseAudioPlayer } from '../baseAudio/baseAudioPlayer';
import {
  BASE_DEMO_DURATION,
  BASE_DEMO_EVENTS,
  BASE_DEMO_HEAVY_DAMAGE,
  BASE_DEMO_STANDARD_DAMAGE,
  BASE_DEMO_TARGET,
  getBaseDemoState,
  type BaseDemoEvent,
} from '../baseAudio/demoScene';
import type { WeaponKind } from '../weapons/types';

/* ───────────────────────── 画布常量与顶视舞台绘制 ───────────────────────── */

const W = 460;
const H = 224;
const CX = W / 2;
const CY = H / 2 - 6;
const PX_PER_CELL = 5.4;
const RANGE_PX = BASE_DEFENSE_ACOUSTICS.engagementRange * PX_PER_CELL;
const FOOT_PX = BASE_DEFENSE_ACOUSTICS.footprintRadius * PX_PER_CELL;
const CORE_PX = BASE_DEFENSE_ACOUSTICS.coreRadius * PX_PER_CELL;
const APRON_PX = BASE_DEFENSE_ACOUSTICS.spawnApronDistance * PX_PER_CELL;
const TAU = Math.PI * 2;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

interface StageOpts {
  time: number;
  turretAngleDeg: number;
  accent: string;
  targetPresent?: boolean;
  targetAngleDeg?: number;
  targetRangeCells?: number;
  locked?: boolean;
  lockProgress?: number;
  firingAge?: number;
  casingAge?: number;
  recoil01?: number;
  impactKind?: 'none' | 'deflect' | 'light' | 'standard' | 'heavy';
  impactAge?: number;
  alarm?: boolean;
  destroyed?: boolean;
  destroyedAge?: number;
  idle?: boolean;
  hpRatio?: number;
  hpText?: string;
  reloadProgress?: number;
  reloadPhase?: string;
  showTarget?: boolean;
  showRange?: boolean;
}

function drawBaseStage(ctx: CanvasRenderingContext2D, dpr: number, o: StageOpts): void {
  const time = o.time;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // 背景
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1528');
  bg.addColorStop(1, '#081020');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(148,163,184,0.10)';
  for (let gx = 14; gx < W; gx += 22) {
    for (let gy = 14; gy < H; gy += 22) ctx.fillRect(gx, gy, 1.4, 1.4);
  }

  // 受击 / 殉爆震屏
  let shakeX = 0;
  let shakeY = 0;
  if (o.impactKind && o.impactKind !== 'none' && o.impactAge !== undefined && o.impactAge < 0.5) {
    const amp =
      (o.impactKind === 'heavy' ? 5 : o.impactKind === 'standard' ? 3 : 1.4) * Math.exp(-o.impactAge * 9);
    shakeX = Math.sin(time * 97) * amp;
    shakeY = Math.cos(time * 83) * amp * 0.8;
  }
  if (o.destroyed && o.destroyedAge !== undefined && o.destroyedAge < 1.2) {
    const amp = 6 * Math.exp(-o.destroyedAge * 2.4);
    shakeX += Math.sin(time * 113) * amp;
    shakeY += Math.cos(time * 91) * amp * 0.8;
  }
  ctx.save();
  ctx.translate(shakeX, shakeY);

  // 16 格射界
  if (o.showRange !== false) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56,189,248,0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(CX, CY, RANGE_PX, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(125,211,252,0.55)';
    ctx.font = '10px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText('16 格射界', CX + RANGE_PX - 4, CY - RANGE_PX + 12);
    ctx.restore();
  }

  // 基地平台（2.4 格，不阻挡）与停机坪（正东 2.6 格）
  ctx.save();
  ctx.strokeStyle = 'rgba(148,163,184,0.32)';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.arc(CX, CY, FOOT_PX, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(125,211,252,0.55)';
  ctx.fillRect(CX + APRON_PX - 2, CY - 3, 4, 6);
  ctx.font = '9px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('停机坪', CX + APRON_PX + 4, CY + 3);
  ctx.restore();

  // 核心待机脉动
  if (o.idle && !o.destroyed) {
    for (let k = 0; k < 3; k++) {
      const ph = (time * 0.5 + k / 3) % 1;
      ctx.strokeStyle = `rgba(56,189,248,${(1 - ph) * 0.32})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(CX, CY, CORE_PX + ph * 26, 0, TAU);
      ctx.stroke();
    }
  }

  // 核心（1.5 格）
  if (o.destroyed) {
    ctx.fillStyle = 'rgba(30,41,59,0.9)';
    ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  } else {
    const glow = o.alarm ? 0.5 + 0.4 * Math.sin(time * TAU * 2.5) : 0.55;
    ctx.fillStyle = '#0f2138';
    ctx.strokeStyle = o.accent;
    ctx.shadowColor = o.accent;
    ctx.shadowBlur = 10 * glow;
  }
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 8;
    const px = CX + Math.cos(a) * CORE_PX;
    const py = CY + Math.sin(a) * CORE_PX;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 炮塔（与核心同轴，0° = 正东）
  if (!o.destroyed) {
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate((o.turretAngleDeg * Math.PI) / 180);
    const recoil = (o.recoil01 ?? 0) * 4;
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.roundRect(2 - recoil, -2.4, 20, 4.8, 1.6);
    ctx.fill();
    ctx.fillStyle = '#64748b';
    ctx.fillRect(17 - recoil, -3.2, 5, 6.4);
    ctx.fillStyle = o.accent;
    ctx.beginPath();
    ctx.arc(0, 0, 5.6, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#0b1528';
    ctx.beginPath();
    ctx.arc(0, 0, 2.2, 0, TAU);
    ctx.fill();

    // 炮口焰与烟环
    if (o.firingAge !== undefined && o.firingAge >= 0 && o.firingAge < 0.16) {
      const k = 1 - o.firingAge / 0.16;
      const fx = 24;
      const grad = ctx.createRadialGradient(fx, 0, 0, fx, 0, 26 * (0.6 + 0.4 * k));
      grad.addColorStop(0, `rgba(255,247,214,${0.95 * k})`);
      grad.addColorStop(0.35, `rgba(251,191,36,${0.75 * k})`);
      grad.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(fx, 0, 26 * (0.6 + 0.4 * k), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `rgba(226,232,240,${0.35 * k})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(fx + o.firingAge * 120, 0, 6 + o.firingAge * 60, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    // 右侧抛壳口飞出的黄铜弹壳
    if (o.casingAge !== undefined && o.casingAge >= 0 && o.casingAge < 0.95) {
      const a = o.casingAge;
      const bx = CX + 12 + a * 95;
      const by = CY + 6 - a * 70 + a * a * 130;
      const alpha = Math.max(0, 1 - a / 0.95);
      ctx.fillStyle = `rgba(250,204,21,${0.9 * alpha})`;
      ctx.beginPath();
      ctx.arc(bx, by, 2.1, 0, TAU);
      ctx.fill();
    }
  }

  // 目标（敌方坦克）
  if (o.showTarget) {
    const ang = ((o.targetAngleDeg ?? BASE_DEMO_TARGET.angleDeg) * Math.PI) / 180;
    const dist = (o.targetRangeCells ?? BASE_DEMO_TARGET.rangeCells) * PX_PER_CELL;
    const tx = CX + Math.cos(ang) * dist;
    const ty = CY + Math.sin(ang) * dist;
    const present = o.targetPresent !== false;
    ctx.save();
    ctx.globalAlpha = present ? 1 : 0.28;
    ctx.translate(tx, ty);
    ctx.rotate(ang + Math.PI);
    ctx.fillStyle = '#7f1d1d';
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-7, -5, 14, 10, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fca5a5';
    ctx.fillRect(2, -1.4, 9, 2.8);
    ctx.restore();

    if (present) {
      const p = clamp(o.lockProgress ?? 0, 0, 1);
      if (o.locked) {
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.6;
        const s = 12;
        const corners: ReadonlyArray<readonly [number, number]> = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ];
        for (const [sx, sy] of corners) {
          ctx.beginPath();
          ctx.moveTo(tx + sx * s, ty + sy * (s - 4));
          ctx.lineTo(tx + sx * s, ty + sy * s);
          ctx.lineTo(tx + sx * (s - 4), ty + sy * s);
          ctx.stroke();
        }
        ctx.fillStyle = '#fca5a5';
        ctx.font = '9px "Cascadia Code", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('LOCKED', tx, ty - 17);
      } else if (p > 0) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tx, ty, 15, -Math.PI / 2, -Math.PI / 2 + TAU * p);
        ctx.stroke();
      }
    }
  }

  // 装填进度环
  if (o.reloadProgress !== undefined) {
    const p = clamp(o.reloadProgress, 0, 1);
    ctx.strokeStyle = 'rgba(251,191,36,0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(CX, CY, 19, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(CX, CY, 19, -Math.PI / 2, -Math.PI / 2 + TAU * p);
    ctx.stroke();
    if (o.reloadPhase) {
      ctx.fillStyle = '#fde68a';
      ctx.font = '10px "Cascadia Code", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(o.reloadPhase, CX, CY + 36);
    }
  }

  // 受击冲击环与火花
  if (o.impactKind && o.impactKind !== 'none' && o.impactAge !== undefined && o.impactAge < 0.8) {
    const a = o.impactAge;
    const k = 1 - a / 0.8;
    const color =
      o.impactKind === 'deflect'
        ? '186,230,253'
        : o.impactKind === 'light'
          ? '253,224,71'
          : o.impactKind === 'standard'
            ? '251,146,60'
            : '248,113,113';
    const maxR =
      o.impactKind === 'heavy' ? 78 : o.impactKind === 'standard' ? 52 : o.impactKind === 'light' ? 24 : 32;
    const ang = ((o.targetAngleDeg ?? BASE_DEMO_TARGET.angleDeg) * Math.PI) / 180;
    const ix = CX + Math.cos(ang) * CORE_PX;
    const iy = CY + Math.sin(ang) * CORE_PX;
    for (let ring = 0; ring < 2; ring++) {
      const r = CORE_PX + 4 + a * maxR * (1 - ring * 0.35);
      ctx.strokeStyle = `rgba(${color},${k * (0.8 - ring * 0.35)})`;
      ctx.lineWidth = (o.impactKind === 'heavy' ? 3.2 : 2) * (1 - ring * 0.3);
      ctx.beginPath();
      ctx.arc(ix, iy, Math.max(2, r), 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < 6; i++) {
      const sa = ang + Math.PI + (i - 2.5) * 0.32;
      const sr = CORE_PX + 6 + a * (o.impactKind === 'heavy' ? 90 : 60) * (0.6 + (i % 3) * 0.2);
      ctx.fillStyle = `rgba(254,240,138,${k})`;
      ctx.fillRect(ix + Math.cos(sa) * sr - 1, iy + Math.sin(sa) * sr - 1, 2.2, 2.2);
    }
  }

  // 耐久告急警报脉冲环
  if (o.alarm && !o.destroyed) {
    const pulse = 0.5 + 0.5 * Math.sin(time * TAU * 1.25);
    ctx.strokeStyle = `rgba(248,113,113,${0.3 + 0.45 * pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(CX, CY, CORE_PX + 6 + pulse * 6, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = `rgba(254,202,202,${0.65 + 0.35 * pulse})`;
    ctx.font = 'bold 10px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HP ≤ 25% · 告急', CX, CY - RANGE_PX + 24);
  }

  // 被毁：爆炸冲击环 + 残骸 + 终局文字
  if (o.destroyed) {
    const a = o.destroyedAge ?? 0;
    const dark = Math.min(0.62, a * 1.6);
    ctx.fillStyle = `rgba(4,8,16,${dark})`;
    ctx.fillRect(-20, -20, W + 40, H + 40);
    for (let ring = 0; ring < 3; ring++) {
      const ra = a - ring * 0.14;
      if (ra < 0) continue;
      const r = CORE_PX + 8 + ra * 150 * (1 - ring * 0.2);
      const alpha = Math.max(0, 1 - ra / 1.25) * (0.85 - ring * 0.22);
      ctx.strokeStyle = `rgba(251,146,60,${alpha})`;
      ctx.lineWidth = 3.4 - ring * 0.7;
      ctx.beginPath();
      ctx.arc(CX, CY, r, 0, TAU);
      ctx.stroke();
    }
    if (a < 1.4) {
      const flash = Math.max(0, 1 - a / 0.35);
      const grad = ctx.createRadialGradient(CX, CY, 0, CX, CY, 90);
      grad.addColorStop(0, `rgba(255,247,214,${0.95 * flash})`);
      grad.addColorStop(0.4, `rgba(249,115,22,${0.6 * flash})`);
      grad.addColorStop(1, 'rgba(239,68,68,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(CX, CY, 90, 0, TAU);
      ctx.fill();
      for (let i = 0; i < 10; i++) {
        const sa = (i / 10) * TAU + 0.3;
        const sr = 10 + a * (70 + (i % 4) * 22);
        const alpha = Math.max(0, 1 - a / 1.4);
        ctx.fillStyle = `rgba(253,186,116,${alpha})`;
        ctx.fillRect(CX + Math.cos(sa) * sr - 1.3, CY + Math.sin(sa) * sr - 1.3, 2.6, 2.6);
      }
    }
    if (a > 0.3) {
      ctx.fillStyle = 'rgba(254,202,202,0.92)';
      ctx.font = 'bold 12px "Cascadia Code", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('BASE DESTROYED · 对局结束', CX, CY + RANGE_PX - 4);
    }
  }
  ctx.restore();

  // 耐久条（含 25% 告急线）
  if (o.hpRatio !== undefined) {
    const ratio = clamp(o.hpRatio, 0, 1);
    const x = 16;
    const y = H - 18;
    const w = W - 32;
    const h = 6;
    ctx.fillStyle = 'rgba(15,27,49,0.9)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 3);
    ctx.fill();
    const col = ratio <= 0.25 ? '#f87171' : ratio <= 0.5 ? '#fbbf24' : '#38bdf8';
    if (ratio > 0) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(x, y, Math.max(2, w * ratio), h, 3);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(248,113,113,0.85)';
    ctx.fillRect(x + w * 0.25 - 0.5, y - 2, 1, h + 4);
    if (o.hpText) {
      ctx.fillStyle = ratio <= 0.25 ? '#fecaca' : '#cbd5e1';
      ctx.font = '10px "Cascadia Code", Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(o.hpText, x + w, y - 4);
    }
  }
}

/* ───────────────────────── DOM 辅助 ───────────────────────── */

type CardId = 'idle' | 'acquire' | 'traverse' | 'fire' | 'reload' | 'hit' | 'alarm' | 'destroyed' | 'turret' | 'wall';

interface CardRuntime {
  id: CardId;
  el: HTMLElement;
  ctx: CanvasRenderingContext2D;
  dpr: number;
  pill: HTMLElement;
  pillText: HTMLElement;
  meterVals: HTMLElement[];
  meterFills: HTMLElement[];
  idleOn: boolean;
  acquireStart: number | null;
  acquireCancelAt: number | null;
  traverseOn: boolean;
  traverseSpeed: number;
  traverseAngle: number;
  fireStart: number | null;
  fireCycleStart: number | null;
  reloadStart: number | null;
  hitHp: number;
  hitKind: 'none' | 'deflect' | 'light' | 'standard' | 'heavy';
  hitStart: number | null;
  hitDamage: number;
  hitWeaponLabel: string;
  hitJudgment: string;
  alarmOn: boolean;
  alarmHpPercent: number;
  destroyedStart: number | null;
  turretRole: BaseTurretRole;
  turretHp: number;
  turretFlashStart: number | null;
  turretFlashKind: 'none' | 'deflect' | 'penetrate' | 'explode';
  turretFlashLabel: string;
  turretFlashJudge: string;
  turretFlashDamage: number;
  wallMaterial: BaseWallMaterial;
  wallHp: number;
  wallFlashStart: number | null;
  wallFlashKind: 'none' | 'hit' | 'explode';
  wallFlashLabel: string;
  wallFlashJudge: string;
  wallFlashDamage: number;
}

const grid = document.getElementById('base-grid');
if (!grid) throw new Error('找不到 #base-grid');
const player = new BaseDefenseAudioPlayer();
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;
const volumeVal = document.getElementById('volume-val');

async function unlockPlayer(): Promise<void> {
  await player.unlock();
  if (volumeSlider) player.setMasterVolume(Number(volumeSlider.value));
}

function makeBtn(label: string, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`.trim();
  b.textContent = label;
  return b;
}

function makeRow(...children: HTMLElement[]): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'btn-row';
  row.append(...children);
  return row;
}

function createRuntime(
  id: CardId,
  index: number,
  accent: string,
  title: string,
  chip: string,
  role: string,
  stageTag: string,
  meterLabels: readonly [string, string, string],
): CardRuntime {
  const card = document.createElement('article');
  card.className = 'card';
  card.style.setProperty('--accent', accent);
  card.dataset.card = id;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `<div class="card-title-wrap"><span class="card-sub">${String(index).padStart(2, '0')}</span><h3 class="card-title">${title}</h3></div><span class="accent-chip"><i></i>${chip}</span>`;
  const roleEl = document.createElement('div');
  roleEl.className = 'role-line';
  roleEl.textContent = role;

  const stage = document.createElement('div');
  stage.className = 'stage';
  const canvas = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');
  const pill = document.createElement('span');
  pill.className = 'stage-pill';
  const dot = document.createElement('i');
  const pillText = document.createElement('span');
  pillText.className = 'pt';
  pillText.textContent = '待机';
  pill.append(dot, pillText);
  const tag = document.createElement('span');
  tag.className = 'stage-ammo';
  tag.textContent = stageTag;
  stage.append(canvas, pill, tag);

  const meters = document.createElement('div');
  meters.className = 'meters';
  const meterVals: HTMLElement[] = [];
  const meterFills: HTMLElement[] = [];
  for (const label of meterLabels) {
    const wrap = document.createElement('div');
    wrap.className = 'meter';
    wrap.innerHTML = `<div class="meter-label"><span>${label}</span><span class="mv">—</span></div><div class="meter-track"><div class="meter-fill"></div></div>`;
    meters.append(wrap);
    meterVals.push(wrap.querySelector<HTMLElement>('.mv')!);
    meterFills.push(wrap.querySelector<HTMLElement>('.meter-fill')!);
  }

  card.append(head, roleEl, stage, meters);
  grid!.append(card);

  return {
    id,
    el: card,
    ctx,
    dpr,
    pill,
    pillText,
    meterVals,
    meterFills,
    idleOn: false,
    acquireStart: null,
    acquireCancelAt: null,
    traverseOn: false,
    traverseSpeed: BASE_DEFENSE_ACOUSTICS.traverseSpeedDegPerSec,
    traverseAngle: 0,
    fireStart: null,
    fireCycleStart: null,
    reloadStart: null,
    hitHp: BASE_DEFENSE_ACOUSTICS.maxHp,
    hitKind: 'none',
    hitStart: null,
    hitDamage: 0,
    hitWeaponLabel: '',
    hitJudgment: '—',
    alarmOn: false,
    alarmHpPercent: 12,
    destroyedStart: null,
    turretRole: 'main',
    turretHp: baseTurretSpecOfRole('main').maxHp,
    turretFlashStart: null,
    turretFlashKind: 'none',
    turretFlashLabel: '',
    turretFlashJudge: '—',
    turretFlashDamage: 0,
    wallMaterial: 'brick',
    wallHp: baseWallMaterialSpec('brick').hp,
    wallFlashStart: null,
    wallFlashKind: 'none',
    wallFlashLabel: '',
    wallFlashJudge: '—',
    wallFlashDamage: 0,
  };
}

function addControls(rt: CardRuntime, ...rows: HTMLElement[]): void {
  const controls = document.createElement('div');
  controls.className = 'controls';
  controls.append(...rows);
  rt.el.append(controls);
}

function addSlider(
  rt: CardRuntime,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  format: (v: number) => string,
  onInput: (v: number) => void,
): HTMLInputElement {
  const wrap = document.createElement('div');
  wrap.className = 'slider-rows';
  const row = document.createElement('div');
  row.className = 'slider-row';
  const name = document.createElement('span');
  name.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.className = 'slider';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.setAttribute('aria-label', label);
  const val = document.createElement('span');
  val.className = 'slider-val';
  val.textContent = format(value);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    val.textContent = format(v);
    onInput(v);
  });
  row.append(name, input, val);
  wrap.append(row);
  rt.el.append(wrap);
  return input;
}

function addSpec(rt: CardRuntime, html: string): void {
  const box = document.createElement('div');
  box.className = 'spec-box';
  box.innerHTML = html;
  rt.el.append(box);
}

function addFoot(rt: CardRuntime, left: string, right: string): void {
  const foot = document.createElement('div');
  foot.className = 'card-foot';
  foot.innerHTML = `<span>${left}</span><span>${right}</span>`;
  rt.el.append(foot);
}

function setPill(rt: CardRuntime, text: string, live: boolean): void {
  rt.pillText.textContent = text;
  rt.pill.classList.toggle('is-live', live);
}

function setMeters(rt: CardRuntime, values: readonly string[], fills?: readonly (number | null)[]): void {
  for (let i = 0; i < rt.meterVals.length; i++) {
    rt.meterVals[i].textContent = values[i] ?? '—';
    const f = fills?.[i];
    if (f !== undefined && f !== null) {
      rt.meterFills[i].style.width = `${clamp(f, 0, 1) * 100}%`;
    }
  }
}

/* ───────────────────────── 八张音效卡片 ───────────────────────── */

const RELOAD_PHASES: ReadonlyArray<{ u: number; label: string }> = [
  { u: 0.05, label: '开闩解锁' },
  { u: 0.16, label: '抛壳' },
  { u: 0.36, label: '推弹电机卷链' },
  { u: 0.83, label: '炮弹入膛' },
  { u: 0.9, label: '推杆回缩' },
  { u: 0.955, label: '炮闩闭锁' },
  { u: 0.988, label: '就绪' },
];

function reloadPhaseOf(p: number): string {
  let label = '待开闩';
  for (const ph of RELOAD_PHASES) if (p >= ph.u) label = ph.label;
  return label;
}

// 01 核心待机低鸣
const idle = createRuntime(
  'idle',
  1,
  '#38BDF8',
  '核心待机低鸣',
  '4.0s 无缝循环',
  '基地核心反应堆待机低鸣：A1 55Hz 基频 + 五度/八度泛音 + 0.5Hz 慢呼吸，左右微失谐拍频、冷却气流床与每 2s 一次继电器轻响——固定堡垒的「心跳」。',
  'IDLE · 55Hz',
  ['呼吸相位', '核心电平', '气流床'],
);
const idleToggle = makeBtn('▶ 循环待机低鸣');
idleToggle.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    const next = !idle.idleOn;
    idle.idleOn = next;
    player.setLoop('idle', next, { gain: 0.42 });
    idleToggle.classList.toggle('is-on', next);
    idleToggle.textContent = next ? '⏹ 停止待机低鸣' : '▶ 循环待机低鸣';
  })();
});
addControls(idle, makeRow(idleToggle));
addSpec(
  idle,
  `<strong>驱动规格：</strong>BASE_SPEC · HP 3000 / DEF 300 / 复活延迟 4s<br /><strong>声学构成：</strong>55Hz + 110/165/220Hz 泛音 · 0.5Hz 慢呼吸 · 冷却气流带通 320Hz · 每 2s 继电器轻响<br /><strong>素材：</strong>base-idle-loop.wav（4.0s 无缝循环，接缝逐采样连续）`,
);
addFoot(idle, 'BAKED: base-idle-loop.wav', 'CORE STANDBY HUM');

// 02 索敌与火控锁定
const acquire = createRuntime(
  'acquire',
  2,
  '#22D3EE',
  '索敌与火控锁定',
  '0.6s = acquireTime',
  '三段递进测距脉冲 1175→1320→1480Hz（电子音高上行表达火控解算推进），随后 1760→2349Hz 双音上行确认 + 继电器落位「咔」；目标丢失时双音下行取消。',
  'LOCK · 0.60s',
  ['锁定进度', '目标距离', '剩余锁定'],
);
const lockBtn = makeBtn('▶ 索敌锁定 0.6s', 'btn-primary');
const cancelBtn = makeBtn('目标丢失（取消）');
lockBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    acquire.acquireStart = performance.now();
    acquire.acquireCancelAt = null;
    player.play('acquire', {}, 0.9);
  })();
});
cancelBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    acquire.acquireStart = null;
    acquire.acquireCancelAt = performance.now();
    player.play('acquire-cancel', {}, 0.85);
  })();
});
addControls(acquire, makeRow(lockBtn, cancelBtn));
addSpec(
  acquire,
  `<strong>驱动规格：</strong>acquireTime = 0.6s · 射界 16 格 · 开火容差 2°<br /><strong>声学构成：</strong>三段测距脉冲 1175 / 1320 / 1480Hz → 锁定双音 1760 / 2349Hz + 继电器 640 / 1240 / 2080Hz<br /><strong>素材：</strong>base-acquire-lock.wav（严格 0.6s）· base-acquire-cancel.wav`,
);
addFoot(acquire, 'BAKED: base-acquire-lock.wav / base-acquire-cancel.wav', 'FIRE-CONTROL LOCK');

// 03 炮塔回转伺服
const traverse = createRuntime(
  'traverse',
  3,
  '#60A5FA',
  '炮塔回转伺服',
  '55°/s · 120 齿座圈',
  '固定座圈 120 齿回转减速器 + 伺服电机：齿频随实际角速度比例变化（55°/s 约 18.3Hz），减速器啸叫、摩擦噪声齿频调幅与壳体低频共鸣；起停带受力闷响与制动落位咔声。',
  'SERVO · 55°/s',
  ['角速度', '转速比', '齿频'],
);
const travToggle = makeBtn('▶ 回转伺服循环');
const applyTraverseLoop = (): void => {
  if (!traverse.traverseOn || traverse.traverseSpeed <= 0) {
    player.setLoop('traverse', false);
    return;
  }
  player.setLoop('traverse', true, {
    gain: 0.55,
    rate: traverse.traverseSpeed / BASE_DEFENSE_ACOUSTICS.traverseSpeedDegPerSec,
  });
};
travToggle.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    traverse.traverseOn = !traverse.traverseOn;
    travToggle.classList.toggle('is-on', traverse.traverseOn);
    travToggle.textContent = traverse.traverseOn ? '⏹ 停止回转伺服' : '▶ 回转伺服循环';
    applyTraverseLoop();
  })();
});
addControls(traverse, makeRow(travToggle));
addSlider(
  traverse,
  '目标角速度',
  0,
  BASE_DEFENSE_ACOUSTICS.traverseSpeedDegPerSec,
  1,
  BASE_DEFENSE_ACOUSTICS.traverseSpeedDegPerSec,
  (v) => `${v.toFixed(0)}°/s`,
  (v) => {
    traverse.traverseSpeed = v;
    if (traverse.traverseOn) applyTraverseLoop();
  },
);
addSpec(
  traverse,
  `<strong>驱动规格：</strong>traverseSpeedDegPerSec = 55°/s（0.96 rad/s）<br /><strong>声学构成：</strong>齿频 120/2π×ω（满速 18.3Hz）+ 电机 84→122Hz + 减速器啸叫 8×/16× 齿频<br /><strong>素材：</strong>base-traverse-loop.wav（2.0s 循环）· base-traverse-cycle.wav（起停动作）`,
);
addFoot(traverse, 'BAKED: base-traverse-loop.wav / base-traverse-cycle.wav', 'SLEWING SERVO');

// 04 固定式标准炮开火
const fire = createRuntime(
  'fire',
  4,
  '#F59E0B',
  '固定式标准炮开火',
  '75mm · 单发 240',
  '75mm 膛口冲击 + 44/88/141Hz 固定炮座共鸣 + 液压驻退复进 + 右侧抛壳口黄铜弹壳三连清响；比车载标准炮更低沉、尾音更长。',
  'FIRE · 75mm',
  ['口径', '弹速', '后坐冲量'],
);
const fireBtn = makeBtn('▶ 单发开火', 'btn-primary');
const fireCycleBtn = makeBtn('▶ 开火 + 自动装填（2.4s）');
fireBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    fire.fireStart = performance.now();
    fire.fireCycleStart = null;
    player.play('fire', {}, 0.95);
  })();
});
fireCycleBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    const now = performance.now();
    fire.fireStart = now;
    fire.fireCycleStart = now;
    player.play('fire', {}, 0.95);
    player.play('reload', {}, 0.78);
  })();
});
addControls(fire, makeRow(fireBtn, fireCycleBtn));
addSpec(
  fire,
  `<strong>驱动规格：</strong>固定式标准炮 · 75mm · 单发 240 伤害 · 穿深 178 · 弹速 34 格/s · 散布 ±0.5°<br /><strong>声学构成：</strong>点火脆响 2750Hz · 燃气爆裂 690Hz · 低频冲击 92→44Hz · 炮座模态 44/88/141Hz · 抛壳三连清响<br /><strong>素材：</strong>base-turret-fire.wav`,
);
addFoot(fire, 'BAKED: base-turret-fire.wav', 'FIXED EMPLACEMENT 75MM');

// 05 自动装填循环
const reload = createRuntime(
  'reload',
  5,
  '#FBBF24',
  '自动装填循环',
  '2.4s = 装填周期',
  '固定装弹机单发装填节拍：开闩解锁 → 抛壳 → 推弹电机卷链（8 次滚轮细响）→ 炮弹入膛沉响 → 推杆回缩 → 炮闩闭锁重响（落在 2.4s 前一刻）→ 锁定销与就绪继电器。',
  'AUTOLOADER · 2.4s',
  ['装填进度', '剩余时间', '当前阶段'],
);
const reloadBtn = makeBtn('▶ 自动装填（2.4s）', 'btn-primary');
reloadBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    reload.reloadStart = performance.now();
    player.play('reload', {}, 0.9);
  })();
});
addControls(reload, makeRow(reloadBtn));
addSpec(
  reload,
  `<strong>驱动规格：</strong>baseTurretCycleSeconds = 2.4s（固定炮座自动供弹，比车载 1.9s 慢 0.5s）<br /><strong>声学构成：</strong>开闩 620/1380Hz → 抛壳 3050/4520Hz → 推弹电机 78→96Hz + 滚轮 8 连 → 闭锁 300/620/1280Hz<br /><strong>素材：</strong>base-turret-reload.wav（时长严格等于 2.4s）`,
);
addFoot(reload, 'BAKED: base-turret-reload.wav', 'AUTOLOADER CYCLE');

// 06 基地受击：跳弹与击穿
const hit = createRuntime(
  'hit',
  6,
  '#F87171',
  '基地受击：跳弹与击穿',
  'DEF 300 · HP 3000',
  '按真实弹道结算 evaluateWeaponAgainstBase 分类：未击穿为高模态金属跳弹「锵—」+ 下滑跳飞音；击穿为厚甲闷爆 + 低频板腔共鸣 + 结构应力呻吟 + 双音受击警报，强度随实际伤害连续缩放。',
  'IMPACT · DEF 300',
  ['判定', '本次伤害', '基地剩余 HP'],
);
const mgInput = classifyBaseHitAudio('machine-gun');
const lightInput = classifyBaseHitAudio('light-cannon');
const stdInput = classifyBaseHitAudio('standard-cannon');
const heavyInput = classifyBaseHitAudio('heavy-cannon');

const addHitButton = (label: string, weaponId: WeaponKind, cls = ''): HTMLButtonElement => {
  const btn = makeBtn(label, cls);
  btn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      const input = classifyBaseHitAudio(weaponId);
      const kind: CardRuntime['hitKind'] = !input.penetrating
        ? 'deflect'
        : weaponId === 'heavy-cannon'
          ? 'heavy'
          : weaponId === 'light-cannon'
            ? 'light'
            : 'standard';
      hit.hitKind = kind;
      hit.hitStart = performance.now();
      hit.hitDamage = input.damage;
      hit.hitWeaponLabel =
        weaponId === 'heavy-cannon'
          ? '重炮'
          : weaponId === 'standard-cannon'
            ? '标准炮'
            : weaponId === 'light-cannon'
              ? '轻炮'
              : '机枪';
      hit.hitJudgment = input.penetrating ? '击穿' : '未击穿';
      hit.hitHp = Math.max(0, hit.hitHp - input.damage);
      if (input.penetrating) {
        player.play('hit-penetrate', { penetrating: true, damage: input.damage, weaponId }, 0.9);
      } else {
        player.play('hit-deflect', { penetrating: false, weaponId }, 0.9);
      }
    })();
  });
  return btn;
};

const hitMgBtn = addHitButton(`未击穿 · 机枪（${mgInput.damage.toFixed(0)}）`, 'machine-gun');
const hitLightBtn = addHitButton(`轻炮擦伤（${lightInput.damage.toFixed(2)}）`, 'light-cannon');
const hitStdBtn = addHitButton(`标准炮击穿（${stdInput.damage.toFixed(2)}）`, 'standard-cannon', 'btn-primary');
const hitHeavyBtn = addHitButton(`重炮击穿（${heavyInput.damage.toFixed(0)}）`, 'heavy-cannon', 'btn-primary');
const hitResetBtn = makeBtn('↺ 重置基地耐久');
hitResetBtn.addEventListener('click', () => {
  hit.hitHp = BASE_DEFENSE_ACOUSTICS.maxHp;
  hit.hitKind = 'none';
  hit.hitStart = null;
  hit.hitDamage = 0;
  hit.hitJudgment = '—';
  hit.hitWeaponLabel = '';
});
addControls(hit, makeRow(hitMgBtn, hitLightBtn), makeRow(hitStdBtn, hitHeavyBtn, hitResetBtn));
addSpec(
  hit,
  `<strong>驱动规格：</strong>DEF 300 · HP 3000 · 击穿门槛 0.4<br /><strong>弹道标定：</strong>机枪 105/300=0.35 未击穿（0 伤害）· 轻炮 ${lightInput.damage.toFixed(2)} 伤害 · 标准炮 ${stdInput.damage.toFixed(2)} 伤害（20 发打爆）· 重炮 ${heavyInput.damage.toFixed(0)} 伤害（6 发打爆）<br /><strong>素材：</strong>base-hit-deflect.wav · base-hit-penetrate.wav（按伤害参数渲染）`,
);
addFoot(hit, 'BAKED: base-hit-deflect.wav / base-hit-penetrate.wav', 'ARMOR IMPACT · DEF 300');

// 07 耐久告急警报
const alarm = createRuntime(
  'alarm',
  7,
  '#FB7185',
  '耐久告急警报',
  'HP ≤ 25%',
  '基地耐久跌破 25%（750 / 3000）触发的两音循环警报：620Hz / 466Hz「呜—哇」交替两遍 + 低八度托底与 2/3 次谐波，1.6s 无缝循环，干净不刺耳。',
  'ALARM · ≤ 25%',
  ['当前耐久', '告急阈值', '循环长度'],
);
const alarmToggle = makeBtn('▶ 循环告急警报');
alarmToggle.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    alarm.alarmOn = !alarm.alarmOn;
    alarmToggle.classList.toggle('is-on', alarm.alarmOn);
    alarmToggle.textContent = alarm.alarmOn ? '⏹ 停止告急警报' : '▶ 循环告急警报';
    player.setLoop('alarm', alarm.alarmOn, { gain: 0.5 });
  })();
});
addControls(alarm, makeRow(alarmToggle));
addSlider(alarm, '当前耐久', 0, 25, 0.5, 12, (v) => `${v.toFixed(1)}%`, (v) => {
  alarm.alarmHpPercent = v;
});
addSpec(
  alarm,
  `<strong>触发条件：</strong>HP ≤ BASE_SPEC.maxHp × 25% = 750 / 3000<br /><strong>声学构成：</strong>620Hz（A 音）→ 466Hz（B 音）交替两遍 · 低八度 110 / 82Hz 托底 · 2/3 次谐波 · 1.6s 循环<br /><strong>素材：</strong>base-alarm-loop.wav（1.6s 无缝循环）`,
);
addFoot(alarm, 'BAKED: base-alarm-loop.wav', 'LOW-HP KLAXON');

// 08 基地被毁 · 对局结束
const destroyed = createRuntime(
  'destroyed',
  8,
  '#EF4444',
  '基地被毁 · 对局结束',
  'HP 归零 · 立即判负',
  '核心殉爆（58→19Hz 次低频下潜 + 厚板模态）→ 两次延迟副爆 → 反应堆断电滑频（540→38Hz）→ 结构垮塌噪声床与残骸坠落清响；任意一方基地被毁，对局立即结束。',
  'GAME OVER',
  ['主爆下潜', '爆炸链', '尾音时长'],
);
const destroyBtn = makeBtn('▶ 基地被毁（对局结束）', 'btn-danger');
destroyBtn.addEventListener('click', () => {
  void (async () => {
    await unlockPlayer();
    destroyed.destroyedStart = performance.now();
    player.play('destroyed', {}, 1.0);
  })();
});
addControls(destroyed, makeRow(destroyBtn));
addSpec(
  destroyed,
  `<strong>驱动规格：</strong>HP 归零 → 基地被毁、炮塔停火、不再允许重生、对局立即结束<br /><strong>声学构成：</strong>核心殉爆 58→19Hz + 厚板 36/72/118/204Hz · 副爆 0.28s / 0.64s · 断电滑频 540→38Hz · 垮塌 110Hz 噪声床<br /><strong>素材：</strong>base-destroyed.wav`,
);
addFoot(destroyed, 'BAKED: base-destroyed.wav', 'CORE DETONATION · MATCH OVER');

// 09 炮塔受击与爆炸（新版基地：主炮塔 + 双副炮塔）
const turret = createRuntime(
  'turret',
  9,
  '#FB923C',
  '炮塔受击与爆炸',
  '主塔 1200/300 · 副塔 500/180',
  '新版基地一主两副炮塔：主炮塔（门楼塔顶 HP 1200 / DEF 300）与副炮塔（角楼塔顶 HP 500 / DEF 180）独立受击与摧毁。未击穿为壳体高模态跳弹；击穿为壳体闷爆 + 壳体模态 + 局部告警滴答；被摧毁时按主/副塔触发不同体量爆炸。',
  'TURRET · HP 1200 / 500',
  ['判定', '本次伤害', '炮塔耐久'],
);
const WEAPON_LABELS: Readonly<Record<WeaponKind, string>> = {
  'machine-gun': '机枪',
  'light-cannon': '轻炮',
  'standard-cannon': '标准炮',
  'heavy-cannon': '重炮',
};
const ROLE_NAMES: Readonly<Record<BaseTurretRole, string>> = { main: '主炮塔', secondary: '副炮塔' };

function makeTurretHitBtn(role: BaseTurretRole, weaponId: WeaponKind, cls = ''): HTMLButtonElement {
  const input = classifyBaseTurretHitAudio(role, weaponId);
  const roleName = ROLE_NAMES[role];
  const wName = WEAPON_LABELS[weaponId];
  const dmgText = input.damage < 10 ? input.damage.toFixed(1) : input.damage.toFixed(0);
  const label = input.penetrating
    ? `${roleName} · ${wName}击穿（${dmgText}）`
    : `${roleName} · ${wName}跳弹（0）`;
  const btn = makeBtn(label, cls);
  btn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      const maxHp = baseTurretSpecOfRole(role).maxHp;
      if (turret.turretRole !== role || turret.turretHp <= 0) {
        turret.turretRole = role;
        turret.turretHp = maxHp;
      }
      turret.turretFlashKind = input.penetrating ? 'penetrate' : 'deflect';
      turret.turretFlashStart = performance.now();
      turret.turretFlashJudge = input.penetrating ? '击穿' : '未击穿';
      turret.turretFlashDamage = input.damage;
      turret.turretFlashLabel = `${roleName} · ${wName}${input.penetrating ? '击穿' : '跳弹'}`;
      if (input.penetrating) {
        turret.turretHp = Math.max(0, turret.turretHp - input.damage);
        player.play(
          'turret-hit-penetrate',
          { role, penetrating: true, damage: input.damage, weaponId },
          0.9,
        );
      } else {
        player.play('turret-hit-deflect', { role, penetrating: false, weaponId }, 0.9);
      }
    })();
  });
  return btn;
}

function makeTurretExplodeBtn(role: BaseTurretRole): HTMLButtonElement {
  const btn = makeBtn(role === 'main' ? '主炮塔被摧毁爆炸' : '副炮塔被摧毁爆炸', 'btn-danger');
  btn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      turret.turretRole = role;
      turret.turretHp = 0;
      turret.turretFlashKind = 'explode';
      turret.turretFlashStart = performance.now();
      turret.turretFlashJudge = '摧毁';
      turret.turretFlashDamage = baseTurretSpecOfRole(role).maxHp;
      turret.turretFlashLabel = role === 'main' ? '主炮塔被摧毁 · 殉爆' : '副炮塔被摧毁 · 弹链爆燃';
      player.play(role === 'main' ? 'turret-explode-main' : 'turret-explode-secondary', {}, 1.0);
    })();
  });
  return btn;
}

const turretResetBtn = makeBtn('↺ 重置炮塔耐久');
turretResetBtn.addEventListener('click', () => {
  turret.turretHp = baseTurretSpecOfRole(turret.turretRole).maxHp;
  turret.turretFlashKind = 'none';
  turret.turretFlashStart = null;
  turret.turretFlashJudge = '—';
  turret.turretFlashDamage = 0;
  turret.turretFlashLabel = '';
});
addControls(
  turret,
  makeRow(
    makeTurretHitBtn('main', 'machine-gun'),
    makeTurretHitBtn('main', 'standard-cannon', 'btn-primary'),
    makeTurretHitBtn('main', 'heavy-cannon', 'btn-primary'),
  ),
  makeRow(
    makeTurretHitBtn('secondary', 'machine-gun'),
    makeTurretHitBtn('secondary', 'light-cannon'),
    makeTurretHitBtn('secondary', 'standard-cannon'),
    makeTurretHitBtn('secondary', 'heavy-cannon', 'btn-primary'),
  ),
  makeRow(makeTurretExplodeBtn('main'), makeTurretExplodeBtn('secondary'), turretResetBtn),
);
addSpec(
  turret,
  `<strong>驱动规格：</strong>主炮塔 HP 1200 / DEF 300（重炮 3 发）· 副炮塔 HP 500 / DEF 180（重炮 1 发、标准炮 3 发、机枪可磨穿）<br /><strong>声学构成：</strong>跳弹 1040/1780/2860/4100Hz · 击穿壳体模态 160/320/620/1180/2040Hz + 局部告警 980/735Hz · 主塔 66→22Hz 殉爆 + 75mm 弹药两连补爆 · 副塔 5 连弹链爆点<br /><strong>素材：</strong>base-turret-hit-{deflect,penetrate}.wav · base-turret-explode-{main,secondary}.wav`,
);
addFoot(turret, 'BAKED: base-turret-hit-*.wav / base-turret-explode-*.wav', 'TURRET IMPACT & DETONATION');

// 10 基地城墙受击与炸毁（砖 / 冰 / 钢三材质）
const wall = createRuntime(
  'wall',
  10,
  '#A78BFA',
  '基地城墙受击与炸毁',
  '砖 190/520 · 冰 60/110 · 钢 200/1000',
  '逐图瓮城材质：砖墙（陶土砖 / 砖石 / 红砖 DEF 190 / HP 520）、冰晶雪壁（DEF 60 / HP 110）、防爆钢墙（DEF 200 / HP 1000）。受击按材质发声并随伤害缩放：砖为闷响 + 砖砌模态，冰为高模态冰晶脆鸣，钢为非谐波钢板长余振；炸毁为对应材质的塌落 / 碎冰瀑布 / 钢板撕裂。',
  'WALL · BRICK / ICE / STEEL',
  ['判定', '本次伤害', '墙体耐久'],
);
const WALL_NAMES: Readonly<Record<BaseWallMaterial, string>> = { brick: '砖墙', ice: '冰壁', steel: '钢墙' };
const WALL_COLORS: Readonly<Record<BaseWallMaterial, string>> = {
  brick: '#BF3F2E',
  ice: '#7DD3FC',
  steel: '#64748B',
};
const WALL_HIT_KINDS: Readonly<Record<BaseWallMaterial, 'wall-hit-brick' | 'wall-hit-ice' | 'wall-hit-steel'>> = {
  brick: 'wall-hit-brick',
  ice: 'wall-hit-ice',
  steel: 'wall-hit-steel',
};
const WALL_EXPLODE_KINDS: Readonly<
  Record<BaseWallMaterial, 'wall-explode-brick' | 'wall-explode-ice' | 'wall-explode-steel'>
> = {
  brick: 'wall-explode-brick',
  ice: 'wall-explode-ice',
  steel: 'wall-explode-steel',
};

function makeWallHitBtn(material: BaseWallMaterial, weaponId: WeaponKind, cls = ''): HTMLButtonElement {
  const input = classifyBaseWallHitAudio(material, weaponId);
  const wName = WALL_NAMES[material];
  const wLabel = WEAPON_LABELS[weaponId];
  const dmgText = input.damage < 10 ? input.damage.toFixed(1) : input.damage.toFixed(0);
  const btn = makeBtn(`${wName} · ${wLabel}（${dmgText}）`, cls);
  btn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      const spec = baseWallMaterialSpec(material);
      if (wall.wallMaterial !== material || wall.wallHp <= 0) {
        wall.wallMaterial = material;
        wall.wallHp = spec.hp;
      }
      wall.wallFlashKind = 'hit';
      wall.wallFlashStart = performance.now();
      wall.wallFlashJudge = input.penetrating ? '击穿' : '未击穿';
      wall.wallFlashDamage = input.damage;
      wall.wallFlashLabel = `${wName} · ${wLabel}${input.penetrating ? '击穿' : '跳弹'}`;
      if (input.penetrating) wall.wallHp = Math.max(0, wall.wallHp - input.damage);
      player.play(
        WALL_HIT_KINDS[material],
        { material, penetrating: input.penetrating, damage: input.damage, weaponId },
        0.9,
      );
    })();
  });
  return btn;
}

function makeWallExplodeBtn(material: BaseWallMaterial): HTMLButtonElement {
  const btn = makeBtn(`${WALL_NAMES[material]}被炸毁`, 'btn-danger');
  btn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      wall.wallMaterial = material;
      wall.wallHp = 0;
      wall.wallFlashKind = 'explode';
      wall.wallFlashStart = performance.now();
      wall.wallFlashJudge = '炸毁';
      wall.wallFlashDamage = baseWallMaterialSpec(material).hp;
      wall.wallFlashLabel = `${WALL_NAMES[material]}被炸毁`;
      player.play(WALL_EXPLODE_KINDS[material], { material }, 1.0);
    })();
  });
  return btn;
}

const wallResetBtn = makeBtn('↺ 重置墙体耐久');
wallResetBtn.addEventListener('click', () => {
  wall.wallHp = baseWallMaterialSpec(wall.wallMaterial).hp;
  wall.wallFlashKind = 'none';
  wall.wallFlashStart = null;
  wall.wallFlashJudge = '—';
  wall.wallFlashDamage = 0;
  wall.wallFlashLabel = '';
});
addControls(
  wall,
  makeRow(
    makeWallHitBtn('brick', 'light-cannon'),
    makeWallHitBtn('brick', 'standard-cannon', 'btn-primary'),
    makeWallHitBtn('brick', 'heavy-cannon', 'btn-primary'),
  ),
  makeRow(
    makeWallHitBtn('ice', 'light-cannon'),
    makeWallHitBtn('ice', 'standard-cannon', 'btn-primary'),
    makeWallHitBtn('ice', 'heavy-cannon', 'btn-primary'),
  ),
  makeRow(
    makeWallHitBtn('steel', 'light-cannon'),
    makeWallHitBtn('steel', 'standard-cannon', 'btn-primary'),
    makeWallHitBtn('steel', 'heavy-cannon', 'btn-primary'),
  ),
  makeRow(
    makeWallExplodeBtn('brick'),
    makeWallExplodeBtn('ice'),
    makeWallExplodeBtn('steel'),
    wallResetBtn,
  ),
);
addSpec(
  wall,
  `<strong>驱动规格：</strong>砖墙 DEF 178 / HP 520 · 冰晶雪壁 DEF 60 / HP 110 · 防爆钢墙 DEF 178 / HP 1000<br /><strong>声学构成：</strong>砖：闷响 + 230/460/880/1650Hz + 碎砖滚落 · 冰：2100/3350/4800/6400Hz 冰晶模态 · 钢：280/540/1120/1870/2960Hz 长余振<br /><strong>素材：</strong>base-wall-hit-{brick,ice,steel}.wav · base-wall-explode-{brick,ice,steel}.wav`,
);
addFoot(wall, 'BAKED: base-wall-hit-*.wav / base-wall-explode-*.wav', 'RAMPART IMPACT & COLLAPSE');

const cards: Record<CardId, CardRuntime> = {
  idle,
  acquire,
  traverse,
  fire,
  reload,
  hit,
  alarm,
  destroyed,
  turret,
  wall,
};

/* ───────────────────────── 卡片渲染 ───────────────────────── */

function renderIdle(rt: CardRuntime, now: number): void {
  const t = now / 1000;
  const phase = (t * 0.5) % 1;
  drawBaseStage(rt.ctx, rt.dpr, {
    time: t,
    turretAngleDeg: 0,
    accent: '#38BDF8',
    idle: true,
    showTarget: false,
  });
  setPill(rt, rt.idleOn ? '核心待机低鸣 · 循环中' : '待机 · 点击解锁后循环试听', rt.idleOn);
  const level = rt.idleOn ? 0.55 + 0.25 * Math.sin(t * TAU * 0.5) : 0;
  const air = rt.idleOn ? 0.5 + 0.3 * Math.sin(t * TAU * 0.25) : 0;
  setMeters(rt, [phase.toFixed(2), rt.idleOn ? level.toFixed(2) : '—', rt.idleOn ? '运行' : '—'], [
    phase,
    level,
    air,
  ]);
}

function renderAcquire(rt: CardRuntime, now: number): void {
  const elapsed = rt.acquireStart !== null ? (now - rt.acquireStart) / 1000 : -1;
  const acquiring = elapsed >= 0 && elapsed < 0.6;
  const locked = elapsed >= 0.6;
  const canceled = rt.acquireCancelAt !== null && now - rt.acquireCancelAt < 1200;
  const progress = elapsed < 0 ? 0 : clamp(elapsed / 0.6, 0, 1);
  const turretAngle = elapsed < 0 ? 0 : BASE_DEMO_TARGET.angleDeg * clamp(elapsed / 0.5564, 0, 1);

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: turretAngle,
    accent: '#22D3EE',
    targetPresent: true,
    targetAngleDeg: BASE_DEMO_TARGET.angleDeg,
    targetRangeCells: BASE_DEMO_TARGET.rangeCells,
    locked: locked && !canceled,
    lockProgress: canceled ? 0 : progress,
    showTarget: true,
  });

  if (canceled) {
    setPill(rt, '目标丢失 · 已取消锁定', false);
    setMeters(rt, ['0%', '12.5 格', '已取消'], [0, 0.69, 0]);
  } else if (acquiring) {
    setPill(rt, `锁定中 ${elapsed.toFixed(2)}s / 0.60s`, true);
    setMeters(
      rt,
      [`${Math.round(progress * 100)}%`, '12.5 格', `${Math.max(0, 0.6 - elapsed).toFixed(2)}s`],
      [progress, 0.69, 1 - progress],
    );
  } else if (locked) {
    setPill(rt, '已锁定 · 可开火', true);
    setMeters(rt, ['100%', '12.5 格', '0.00s'], [1, 0.69, 0]);
  } else {
    setPill(rt, '待机 · 点击「索敌锁定 0.6s」', false);
    setMeters(rt, ['0%', '—', '0.60s'], [0, 0, 1]);
  }
}

function renderTraverse(rt: CardRuntime, now: number): void {
  const speed = rt.traverseSpeed;
  const ratio = speed / BASE_DEFENSE_ACOUSTICS.traverseSpeedDegPerSec;
  const toothHz = (120 / TAU) * ((speed * Math.PI) / 180);
  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: rt.traverseAngle,
    accent: '#60A5FA',
    showTarget: false,
  });
  const running = rt.traverseOn && speed > 0;
  setPill(rt, running ? `回转伺服 · ${speed.toFixed(0)}°/s` : '已停止 · 点击「回转伺服循环」', running);
  setMeters(rt, [`${speed.toFixed(0)}°/s`, `${(ratio * 100).toFixed(0)}%`, `${toothHz.toFixed(1)}Hz`], [
    ratio,
    ratio,
    ratio,
  ]);
}

function renderFire(rt: CardRuntime, now: number): void {
  const fireAge = rt.fireStart !== null ? (now - rt.fireStart) / 1000 : Number.POSITIVE_INFINITY;
  const reloadAge = rt.fireCycleStart !== null ? (now - rt.fireCycleStart) / 1000 : Number.POSITIVE_INFINITY;
  const reloading = reloadAge >= 0 && reloadAge < 2.4;
  const rp = reloading ? clamp(reloadAge / 2.4, 0, 1) : undefined;

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#F59E0B',
    targetPresent: true,
    targetAngleDeg: BASE_DEMO_TARGET.angleDeg,
    targetRangeCells: BASE_DEMO_TARGET.rangeCells,
    locked: true,
    showTarget: true,
    firingAge: Number.isFinite(fireAge) ? fireAge : undefined,
    casingAge: Number.isFinite(fireAge) ? fireAge : undefined,
    recoil01: Number.isFinite(fireAge) ? Math.max(0, 1 - fireAge / 0.25) : 0,
    reloadProgress: rp,
    reloadPhase: rp !== undefined ? reloadPhaseOf(rp) : undefined,
  });

  if (fireAge >= 0 && fireAge < 0.6) {
    setPill(rt, '开火！75mm 固定式标准炮', true);
  } else if (reloading) {
    setPill(rt, `自动装填中 ${reloadAge.toFixed(1)}s / 2.4s`, true);
  } else {
    setPill(rt, '待发 · 单发 240 伤害 · 2.4s 装填', false);
  }
  setMeters(rt, ['75mm', '34 格/s', '0.90'], [0.75, 0.8, 0.72]);
}

function renderReload(rt: CardRuntime, now: number): void {
  const age = rt.reloadStart !== null ? (now - rt.reloadStart) / 1000 : -1;
  const active = age >= 0 && age < 2.4;
  const p = active ? clamp(age / 2.4, 0, 1) : 0;
  const phase = active ? reloadPhaseOf(p) : '待机';

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#FBBF24',
    reloadProgress: active ? p : undefined,
    reloadPhase: active ? phase : undefined,
    showTarget: false,
  });

  setPill(rt, active ? `装填中 · ${phase}` : '待机 · 2.4s 单发装填周期', active);
  setMeters(
    rt,
    [`${Math.round(p * 100)}%`, active ? `${Math.max(0, 2.4 - age).toFixed(2)}s` : '2.40s', phase],
    [p, active ? 1 - p : 1, active ? 1 : 0],
  );
}

function renderHit(rt: CardRuntime, now: number): void {
  const age = rt.hitStart !== null ? (now - rt.hitStart) / 1000 : Number.POSITIVE_INFINITY;
  const impactKind = Number.isFinite(age) && age < 0.9 ? rt.hitKind : 'none';
  const hpRatio = rt.hitHp / BASE_DEFENSE_ACOUSTICS.maxHp;
  const judged = rt.hitJudgment !== '—';

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#F87171',
    targetPresent: true,
    targetAngleDeg: BASE_DEMO_TARGET.angleDeg,
    targetRangeCells: BASE_DEMO_TARGET.rangeCells,
    locked: true,
    showTarget: true,
    impactKind,
    impactAge: Number.isFinite(age) ? age : undefined,
    hpRatio,
    hpText: `HP ${rt.hitHp.toFixed(1)} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
  });

  if (judged && age < 0.85) {
    const label =
      rt.hitKind === 'deflect'
        ? '未击穿 · 跳弹'
        : `${rt.hitWeaponLabel}击穿 · -${rt.hitDamage.toFixed(2)}`;
    setPill(rt, label, true);
  } else if (rt.hitHp <= 0) {
    setPill(rt, 'HP 归零 · 需重置耐久', false);
  } else {
    setPill(rt, '待机 · 选择受击武器试听', false);
  }
  const penetrating = rt.hitKind === 'light' || rt.hitKind === 'standard' || rt.hitKind === 'heavy';
  setMeters(
    rt,
    [rt.hitJudgment, judged ? rt.hitDamage.toFixed(2) : '—', rt.hitHp.toFixed(1)],
    [penetrating ? 1 : 0, clamp(rt.hitDamage / BASE_DEMO_HEAVY_DAMAGE, 0, 1), hpRatio],
  );
}

function renderAlarm(rt: CardRuntime, now: number): void {
  const ratio = rt.alarmHpPercent / 100;
  const hp = BASE_DEFENSE_ACOUSTICS.maxHp * ratio;
  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#FB7185',
    alarm: rt.alarmOn,
    hpRatio: ratio,
    hpText: `HP ${Math.round(hp)} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
    showTarget: false,
  });
  setPill(rt, rt.alarmOn ? '告急警报 · 循环中' : '待机 · 拖动耐久滑条试听告急线', rt.alarmOn);
  setMeters(
    rt,
    [
      `${Math.round(hp)} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
      `${Math.round(BASE_DEFENSE_ACOUSTICS.maxHp * BASE_DEFENSE_ACOUSTICS.alarmHpRatio)} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
      '1.60s',
    ],
    [ratio, BASE_DEFENSE_ACOUSTICS.alarmHpRatio, 1],
  );
}

function renderDestroyed(rt: CardRuntime, now: number): void {
  const age = rt.destroyedStart !== null ? (now - rt.destroyedStart) / 1000 : -1;
  const isDestroyed = age >= 0;
  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#EF4444',
    destroyed: isDestroyed,
    destroyedAge: isDestroyed ? age : undefined,
    hpRatio: isDestroyed ? 0 : 1,
    hpText: isDestroyed ? `HP 0 / ${BASE_DEFENSE_ACOUSTICS.maxHp}` : `HP ${BASE_DEFENSE_ACOUSTICS.maxHp} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
    showTarget: false,
  });
  if (!isDestroyed) {
    setPill(rt, '待机 · 点击「基地被毁」', false);
  } else if (age < 1.0) {
    setPill(rt, '核心殉爆！', true);
  } else {
    setPill(rt, '对局结束 · 该方判负', true);
  }
  setMeters(rt, ['58→19Hz', '3 次', '3.8s'], [0.8, 1, 0.76]);
}

function renderTurret(rt: CardRuntime, now: number): void {
  const age = rt.turretFlashStart !== null ? (now - rt.turretFlashStart) / 1000 : Number.POSITIVE_INFINITY;
  const explode = rt.turretFlashKind === 'explode';
  const active = Number.isFinite(age) && age < (explode ? 1.3 : 0.9);
  const maxHp = baseTurretSpecOfRole(rt.turretRole).maxHp;
  const hpRatio = clamp(rt.turretHp / maxHp, 0, 1);

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: '#FB923C',
    targetPresent: !explode,
    targetAngleDeg: BASE_DEMO_TARGET.angleDeg,
    targetRangeCells: BASE_DEMO_TARGET.rangeCells,
    locked: rt.turretFlashKind === 'deflect' || rt.turretFlashKind === 'penetrate',
    showTarget: true,
    impactKind:
      active && !explode
        ? rt.turretFlashKind === 'deflect'
          ? 'deflect'
          : rt.turretFlashDamage >= 240
            ? 'heavy'
            : 'standard'
        : 'none',
    impactAge: active && !explode ? age : undefined,
    hpRatio,
    hpText: `${ROLE_NAMES[rt.turretRole]} HP ${Math.max(0, Math.ceil(rt.turretHp))} / ${maxHp}`,
  });

  // 叠加三炮塔示意标记（门楼主炮塔 + 两角角楼副炮塔）
  const ctx = rt.ctx;
  ctx.save();
  ctx.setTransform(rt.dpr, 0, 0, rt.dpr, 0, 0);
  const pulse = Number.isFinite(age) && age < 0.5 ? 1 - age / 0.5 : 0;
  const markers: ReadonlyArray<readonly [number, number, string, BaseTurretRole]> = [
    [CX - 4, CY, '主', 'main'],
    [CX - 46, CY - 44, '副', 'secondary'],
    [CX - 46, CY + 44, '副', 'secondary'],
  ];
  for (const [mx, my, tag, mrole] of markers) {
    const hitThis = active && rt.turretRole === mrole;
    const dead = hitThis && explode;
    ctx.fillStyle = dead
      ? `rgba(248,113,113,${0.45 + 0.55 * pulse})`
      : hitThis
        ? `rgba(251,146,60,${0.45 + 0.55 * pulse})`
        : mrole === 'main'
          ? 'rgba(56,189,248,0.22)'
          : 'rgba(148,163,184,0.2)';
    ctx.beginPath();
    ctx.arc(mx, my, mrole === 'main' ? 9 : 7, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = hitThis ? '#fdba74' : mrole === 'main' ? '#7dd3fc' : '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '8px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, mx, my + 0.5);
  }
  ctx.restore();

  if (active && rt.turretFlashKind !== 'none') {
    setPill(rt, rt.turretFlashLabel || '—', true);
  } else {
    setPill(rt, '待机 · 选择炮塔受击 / 爆炸试听', false);
  }
  const judged = rt.turretFlashJudge !== '—';
  setMeters(
    rt,
    [
      rt.turretFlashJudge,
      judged ? rt.turretFlashDamage.toFixed(1) : '—',
      `${Math.max(0, Math.ceil(rt.turretHp))} / ${maxHp}`,
    ],
    [
      rt.turretFlashJudge === '击穿' || rt.turretFlashJudge === '摧毁' ? 1 : 0,
      clamp(rt.turretFlashDamage / 520, 0, 1),
      hpRatio,
    ],
  );
}

function renderWall(rt: CardRuntime, now: number): void {
  const age = rt.wallFlashStart !== null ? (now - rt.wallFlashStart) / 1000 : Number.POSITIVE_INFINITY;
  const explode = rt.wallFlashKind === 'explode';
  const active = Number.isFinite(age) && age < (explode ? 1.5 : 0.9);
  const spec = baseWallMaterialSpec(rt.wallMaterial);
  const hpRatio = clamp(rt.wallHp / spec.hp, 0, 1);

  drawBaseStage(rt.ctx, rt.dpr, {
    time: now / 1000,
    turretAngleDeg: BASE_DEMO_TARGET.angleDeg,
    accent: WALL_COLORS[rt.wallMaterial],
    showTarget: false,
    impactKind:
      active && !explode
        ? rt.wallFlashDamage > 380
          ? 'heavy'
          : rt.wallFlashDamage > 80
            ? 'standard'
            : 'light'
        : 'none',
    impactAge: active && !explode ? age : undefined,
    hpRatio,
    hpText: `${WALL_NAMES[rt.wallMaterial]} HP ${Math.max(0, Math.ceil(rt.wallHp))} / ${spec.hp}`,
  });

  // 叠加三种城墙材质色块（当前材质高亮）
  const ctx = rt.ctx;
  ctx.save();
  ctx.setTransform(rt.dpr, 0, 0, rt.dpr, 0, 0);
  const pulse = Number.isFinite(age) && age < 0.5 ? 1 - age / 0.5 : 0;
  const mats: readonly BaseWallMaterial[] = ['brick', 'ice', 'steel'];
  for (let i = 0; i < mats.length; i++) {
    const m = mats[i];
    const mx = 22 + i * 52;
    const my = 14;
    const selected = m === rt.wallMaterial;
    ctx.globalAlpha = selected ? (active ? 0.45 + 0.55 * pulse : 0.95) : 0.32;
    ctx.fillStyle = WALL_COLORS[m];
    ctx.fillRect(mx, my, 42, 8);
    ctx.globalAlpha = 1;
    ctx.fillStyle = selected ? '#e2e8f0' : '#64748b';
    ctx.font = '9px "Cascadia Code", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(WALL_NAMES[m], mx, my + 12);
  }
  ctx.restore();

  if (active && rt.wallFlashKind !== 'none') {
    setPill(rt, rt.wallFlashLabel || '—', true);
  } else {
    setPill(rt, '待机 · 选择城墙受击 / 炸毁试听', false);
  }
  const judged = rt.wallFlashJudge !== '—';
  setMeters(
    rt,
    [
      rt.wallFlashJudge,
      judged ? rt.wallFlashDamage.toFixed(1) : '—',
      `${Math.max(0, Math.ceil(rt.wallHp))} / ${spec.hp}`,
    ],
    [
      rt.wallFlashJudge === '击穿' || rt.wallFlashJudge === '炸毁' ? 1 : 0,
      clamp(rt.wallFlashDamage / 520, 0, 1),
      hpRatio,
    ],
  );
}

/* ───────────────────────── 全流程演示与全局控制 ───────────────────────── */

const demoBanner = document.getElementById('demo-banner');
const demoTimeEl = document.getElementById('demo-time');
const demoLabelEl = document.getElementById('demo-label');
const demoDetailEl = document.getElementById('demo-detail');
const demoStepsEl = document.getElementById('demo-steps');
const demoCanvas = document.getElementById('demo-canvas') as HTMLCanvasElement | null;
const demoCtx = demoCanvas ? demoCanvas.getContext('2d') : null;
const demoDpr = Math.min(2, window.devicePixelRatio || 1);
if (demoCanvas) {
  demoCanvas.width = W * demoDpr;
  demoCanvas.height = H * demoDpr;
}
const allDemoBtn = document.getElementById('all-demo-btn') as HTMLButtonElement | null;
const stopAllBtn = document.getElementById('stop-all-btn') as HTMLButtonElement | null;

const demo = { active: false, startPerf: 0, nextEvent: 0 };
const demoStepChips: Array<{ t: number; el: HTMLElement }> = [];
if (demoStepsEl) {
  for (const ev of BASE_DEMO_EVENTS) {
    if (ev.kind === 'target-enter') continue;
    const chip = document.createElement('span');
    chip.className = 'demo-step';
    chip.textContent = `${ev.t.toFixed(1)}s ${ev.label}`;
    demoStepsEl.append(chip);
    demoStepChips.push({ t: ev.t, el: chip });
  }
}

function currentReloadProgress(t: number): number | undefined {
  if (t >= 0.6 && t < 3.0) return clamp((t - 0.6) / 2.4, 0, 1);
  if (t >= 3.0 && t < 5.4) return clamp((t - 3.0) / 2.4, 0, 1);
  return undefined;
}

function triggerDemoEvent(ev: BaseDemoEvent): void {
  switch (ev.kind) {
    case 'target-enter':
      player.play('traverse-slew', { angleDeg: BASE_DEMO_TARGET.angleDeg }, 0.8);
      break;
    case 'acquire':
      player.play('acquire', {}, 0.85);
      break;
    case 'fire':
      player.play('fire', {}, 0.95);
      break;
    case 'reload':
      player.play('reload', {}, 0.78);
      break;
    case 'hit-deflect':
      player.play('hit-deflect', { penetrating: false, weaponId: 'machine-gun' }, 0.8);
      break;
    case 'hit-standard':
      player.play(
        'hit-penetrate',
        { penetrating: true, damage: BASE_DEMO_STANDARD_DAMAGE, weaponId: 'standard-cannon' },
        0.85,
      );
      break;
    case 'hit-heavy':
      player.play(
        'hit-penetrate',
        { penetrating: true, damage: BASE_DEMO_HEAVY_DAMAGE, weaponId: 'heavy-cannon' },
        0.95,
      );
      break;
    case 'alarm-on':
      player.setLoop('alarm', true, { gain: 0.62 });
      break;
    case 'destroyed':
      player.setLoop('alarm', false);
      player.setLoop('idle', false);
      player.play('destroyed', {}, 1.0);
      break;
  }
}

function resetAllLocal(): void {
  idle.idleOn = false;
  idleToggle.classList.remove('is-on');
  idleToggle.textContent = '▶ 循环待机低鸣';
  acquire.acquireStart = null;
  acquire.acquireCancelAt = null;
  traverse.traverseOn = false;
  travToggle.classList.remove('is-on');
  travToggle.textContent = '▶ 回转伺服循环';
  fire.fireStart = null;
  fire.fireCycleStart = null;
  reload.reloadStart = null;
  hit.hitKind = 'none';
  hit.hitStart = null;
  hit.hitDamage = 0;
  hit.hitJudgment = '—';
  hit.hitWeaponLabel = '';
  alarm.alarmOn = false;
  alarmToggle.classList.remove('is-on');
  alarmToggle.textContent = '▶ 循环告急警报';
  destroyed.destroyedStart = null;
  turret.turretHp = baseTurretSpecOfRole(turret.turretRole).maxHp;
  turret.turretFlashKind = 'none';
  turret.turretFlashStart = null;
  turret.turretFlashJudge = '—';
  turret.turretFlashDamage = 0;
  turret.turretFlashLabel = '';
  wall.wallHp = baseWallMaterialSpec(wall.wallMaterial).hp;
  wall.wallFlashKind = 'none';
  wall.wallFlashStart = null;
  wall.wallFlashJudge = '—';
  wall.wallFlashDamage = 0;
  wall.wallFlashLabel = '';
}

function stopDemo(manual: boolean): void {
  if (!demo.active) return;
  demo.active = false;
  demoBanner?.classList.remove('is-on');
  allDemoBtn?.classList.remove('is-playing');
  if (allDemoBtn) allDemoBtn.textContent = '▶ 全流程演示（待机→回转→锁定→开火→受击→告急→被毁）';
  for (const chip of demoStepChips) chip.el.classList.remove('is-done', 'is-now');
  for (const rt of Object.values(cards)) rt.el.classList.remove('is-demo-active');
  if (manual) player.stopAll();
}

async function startDemo(): Promise<void> {
  await unlockPlayer();
  resetAllLocal();
  player.stopAll();
  demo.active = true;
  demo.startPerf = performance.now();
  demo.nextEvent = 0;
  demoBanner?.classList.add('is-on');
  allDemoBtn?.classList.add('is-playing');
  if (allDemoBtn) allDemoBtn.textContent = '⏹ 停止演示';
  player.setLoop('idle', true, { gain: 0.34 });
}

function updateDemoView(now: number, t: number): void {
  const ds = getBaseDemoState(t);
  if (demoTimeEl) demoTimeEl.textContent = `${t.toFixed(1)}s / ${BASE_DEMO_DURATION.toFixed(0)}s`;
  if (demoLabelEl) demoLabelEl.textContent = ds.label;
  if (demoDetailEl) demoDetailEl.textContent = ds.detail;

  let maxT = -1;
  for (const chip of demoStepChips) {
    const reached = chip.t <= t + 1e-6;
    chip.el.classList.toggle('is-done', reached);
    if (reached && chip.t > maxT) maxT = chip.t;
  }
  for (const chip of demoStepChips) {
    chip.el.classList.toggle('is-now', maxT >= 0 && Math.abs(chip.t - maxT) < 1e-6);
  }

  const activeCards: CardId[] = [];
  if (t < 9.0) activeCards.push('idle');
  if (t < 0.6) activeCards.push('acquire');
  if (t < 0.56) activeCards.push('traverse');
  if ((t >= 0.6 && t < 1.1) || (t >= 3.0 && t < 3.5)) activeCards.push('fire');
  if ((t >= 0.6 && t < 3.0) || (t >= 3.0 && t < 5.4)) activeCards.push('reload');
  if ((t >= 4.8 && t < 5.4) || (t >= 5.6 && t < 6.4) || (t >= 6.5 && t < 7.4)) activeCards.push('hit');
  if (t >= 7.4 && t < 9.0) activeCards.push('alarm');
  if (t >= 9.0 && t < 12.6) activeCards.push('destroyed');
  for (const rt of Object.values(cards)) {
    rt.el.classList.toggle('is-demo-active', activeCards.includes(rt.id));
  }

  if (demoCtx) {
    const reloadProgress = currentReloadProgress(t);
    drawBaseStage(demoCtx, demoDpr, {
      time: now / 1000,
      turretAngleDeg: ds.turretAngleDeg,
      accent: '#38BDF8',
      targetPresent: ds.targetPresent,
      targetAngleDeg: BASE_DEMO_TARGET.angleDeg,
      targetRangeCells: BASE_DEMO_TARGET.rangeCells,
      locked: ds.locked,
      lockProgress: ds.lockProgress,
      showTarget: true,
      firingAge: Number.isFinite(ds.firingAge) ? ds.firingAge : undefined,
      casingAge: Number.isFinite(ds.firingAge) ? ds.firingAge : undefined,
      recoil01: Number.isFinite(ds.firingAge) ? Math.max(0, 1 - ds.firingAge / 0.25) : 0,
      impactKind: ds.impactKind,
      impactAge: Number.isFinite(ds.impactAge) ? ds.impactAge : undefined,
      alarm: ds.alarm,
      destroyed: ds.destroyed,
      destroyedAge: ds.destroyedAge >= 0 ? ds.destroyedAge : undefined,
      idle: t < 9.0,
      hpRatio: ds.hpRatio,
      hpText: `HP ${Math.round(ds.hp)} / ${BASE_DEFENSE_ACOUSTICS.maxHp}`,
      reloadProgress,
      reloadPhase: reloadProgress !== undefined ? reloadPhaseOf(reloadProgress) : undefined,
      showRange: true,
    });
  }
}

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
    resetAllLocal();
    player.stopAll();
  })();
});

/* ───────────────────────── 主循环 ───────────────────────── */

let lastFrame = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;

  if (demo.active) {
    const t = (now - demo.startPerf) / 1000;
    while (demo.nextEvent < BASE_DEMO_EVENTS.length && BASE_DEMO_EVENTS[demo.nextEvent].t <= t) {
      triggerDemoEvent(BASE_DEMO_EVENTS[demo.nextEvent]);
      demo.nextEvent++;
    }
    if (t >= BASE_DEMO_DURATION) {
      stopDemo(false);
    } else {
      updateDemoView(now, t);
    }
  }

  if (traverse.traverseOn && !demo.active) {
    traverse.traverseAngle += traverse.traverseSpeed * dt;
  }

  renderIdle(idle, now);
  renderAcquire(acquire, now);
  renderTraverse(traverse, now);
  renderFire(fire, now);
  renderReload(reload, now);
  renderHit(hit, now);
  renderAlarm(alarm, now);
  renderDestroyed(destroyed, now);
  renderTurret(turret, now);
  renderWall(wall, now);

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
