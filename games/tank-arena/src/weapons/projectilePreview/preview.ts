import './preview.css';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../catalog';
import { evaluateHit, maxFlightDistance, weaponSustainedDps } from '../formulas';
import type { PenetrationLevel, WeaponKind } from '../types';
import {
  FLIGHT_MODELS,
  PROJECTILE_TRACER_COLORS,
  ROUND_MODELS,
  recommendedFlightScale,
} from '../projectileModel';
import {
  paintProjectileFlight,
  renderProjectileRoundCanvas,
} from '../projectileTexture';

/* ───────────────────────── ① 静态弹药卡片 ───────────────────────── */

const roundGrid = document.getElementById('round-grid');
if (!roundGrid) throw new Error('缺少 #round-grid');

for (const [i, id] of WEAPON_ORDER.entries()) {
  const spec = WEAPON_CATALOG[id];
  const m = ROUND_MODELS[id];
  const color = PROJECTILE_TRACER_COLORS[id];

  const card = document.createElement('article');
  card.className = 'rcard projectile-card';
  card.style.setProperty('--c', color);
  card.dataset.round = id;

  const sprite = renderProjectileRoundCanvas(id, { pixelSize: 512 });
  const stage = document.createElement('div');
  stage.className = 'rstage';

  // 在 512 母版画布上叠加战术网格与标尺（放大 2× 绘制）
  const display = document.createElement('canvas');
  display.width = 512;
  display.height = 512;
  const dctx = display.getContext('2d');
  if (dctx) {
    dctx.fillStyle = '#0e1a2e';
    dctx.fillRect(0, 0, 512, 512);
    dctx.strokeStyle = 'rgba(96,165,250,0.07)';
    dctx.lineWidth = 1;
    for (let p = 0; p <= 512; p += 32) {
      dctx.beginPath(); dctx.moveTo(p, 0); dctx.lineTo(p, 512); dctx.stroke();
      dctx.beginPath(); dctx.moveTo(0, p); dctx.lineTo(512, p); dctx.stroke();
    }
    dctx.drawImage(sprite, 0, 0);

    // 底部尺寸标尺：弹底 (22*2=44) 到弹尖 (22+L)*2
    const bx = m.masterOrigin[0] * 2;
    const tx = (m.masterOrigin[0] + m.totalLength) * 2;
    const ry = 426;
    dctx.strokeStyle = 'rgba(125,211,252,0.45)';
    dctx.lineWidth = 1.5;
    dctx.beginPath();
    dctx.moveTo(bx, ry - 6); dctx.lineTo(bx, ry + 6);
    dctx.moveTo(bx, ry); dctx.lineTo(tx, ry);
    dctx.moveTo(tx, ry - 6); dctx.lineTo(tx, ry + 6);
    dctx.stroke();
    dctx.fillStyle = '#7dd3fc';
    dctx.font = '12px Consolas, monospace';
    dctx.textAlign = 'center';
    dctx.fillText(`L = ${m.totalLength} 母版单位 · 最大外径 Ø${(m.maxRadius * 2).toFixed(1)}`, (bx + tx) / 2, ry + 22);
    dctx.textAlign = 'left';
    dctx.fillStyle = '#64748B';
    dctx.fillText(`0${i + 1} / SIDE PROFILE`, 18, 26);
  }
  stage.append(display);

  card.innerHTML = `
    <div class="rcard-head">
      <h4>${m.name}</h4>
      <span class="rcard-cal">${m.caliberMm} mm</span>
    </div>
  `;
  card.append(stage);

  const info = document.createElement('div');
  info.innerHTML = `
    <div class="rammo">${m.ammoName}</div>
    <p class="rnote">${m.designNote}</p>
    <dl class="rspecs">
      <div class="rspec"><dt>伤害 / 穿深</dt><dd>${spec.damage} / ${spec.penetration}</dd></div>
      <div class="rspec"><dt>初速</dt><dd>${spec.muzzleVelocity} 格/s</dd></div>
      <div class="rspec"><dt>极限飞行</dt><dd>${maxFlightDistance(spec).toFixed(0)} 格</dd></div>
      <div class="rspec"><dt>持续 DPS</dt><dd>${weaponSustainedDps(spec).toFixed(0)}</dd></div>
    </dl>
  `;
  card.append(info);
  roundGrid.append(card);
}

/* ───────────────────────── ② 飞行贴图对照卡片 ───────────────────────── */

const flightGrid = document.getElementById('flight-grid');
if (!flightGrid) throw new Error('缺少 #flight-grid');

for (const id of WEAPON_ORDER) {
  const fm = FLIGHT_MODELS[id];
  const card = document.createElement('div');
  card.className = 'fcard';
  card.innerHTML = `<h4>${fm.name}</h4><div class="fsub">${id} · tracer ${fm.tracerColor}</div>`;

  const makeBox = (label: string, trailOn: boolean) => {
    const box = document.createElement('div');
    box.className = 'fbox';
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0e1a2e';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = 'rgba(96,165,250,0.08)';
      for (let x = 0; x < c.width; x += 24) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, c.height); ctx.stroke(); }
      // 左：完整曳光（用 1.35 倍母版缩放居中展示）
      paintProjectileFlight(ctx, id, { centerX: 320, centerY: 80, scale: 2.1, rotation: 0, trail: trailOn });
    }
    box.append(c);
    const tag = document.createElement('span');
    tag.textContent = label;
    box.append(tag);
    return box;
  };

  card.append(makeBox('曳光尾迹效果（俯视 +X）', true));
  card.append(makeBox('裸弹体（trail = false）', false));

  const meta = document.createElement('div');
  meta.className = 'fmeta';
  meta.innerHTML = `<span>碰撞参考半径 ${fm.collisionRadius}</span><span>推荐缩放 ${recommendedFlightScale(40).toFixed(2)}</span>`;
  card.append(meta);
  flightGrid.append(card);
}

/* ───────────────────────── ③ 直线弹道实机试射场 ───────────────────────── */

interface RangeWall { x: number; y: number; w: number; h: number }
interface RangeTarget { x: number; y: number; w: number; h: number; hp: number; maxHp: number; respawnAt: number }
interface LiveRound {
  weaponId: WeaponKind;
  x: number; y: number;
  vx: number; vy: number;
  traveledGrids: number;
  maxGrids: number;
}
interface Particle { x: number; y: number; vx: number; vy: number; age: number; life: number; color: string; size: number }
interface FlashRing { x: number; y: number; age: number; life: number; color: string; r: number }
interface FloatLabel { x: number; y: number; text: string; color: string; age: number; life: number }

const PX_PER_GRID = 36; // 试射场像素/格
const W = 1120;
const H = 470;
const FIRE_ORIGIN = { x: 42, y: H / 2 };

const walls: RangeWall[] = [
  // 上下外墙与右外墙
  { x: 0, y: 0, w: W, h: 16 },
  { x: 0, y: H - 16, w: W, h: 16 },
  { x: W - 16, y: 0, w: 16, h: H },
  { x: 0, y: 0, w: 10, h: H },
  // 场内挡墙（检验直线撞墙即销毁）
  { x: 470, y: 70, w: 26, h: 120 },
  { x: 470, y: 285, w: 26, h: 115 },
  { x: 830, y: 170, w: 28, h: 130 },
];

const targets: RangeTarget[] = [
  { x: 250, y: 60, w: 74, h: 64, hp: 1000, maxHp: 1000, respawnAt: 0 },
  { x: 250, y: 346, w: 74, h: 64, hp: 1000, maxHp: 1000, respawnAt: 0 },
  { x: 640, y: 203, w: 78, h: 64, hp: 1000, maxHp: 1000, respawnAt: 0 },
  { x: 990, y: 55, w: 74, h: 64, hp: 1000, maxHp: 1000, respawnAt: 0 },
  { x: 990, y: 350, w: 74, h: 64, hp: 1000, maxHp: 1000, respawnAt: 0 },
];

let targetDefense = 162;
let selectedWeapon: WeaponKind = 'machine-gun';
let autoFire = false;
let fireTimer = 0;
let simTime = 0;

let liveRounds: LiveRound[] = [];
let particles: Particle[] = [];
let rings: FlashRing[] = [];
let labels: FloatLabel[] = [];
const stats = { fired: 0, full: 0, partial: 0, blocked: 0, wallHit: 0, expired: 0 };

const canvas = document.getElementById('range-canvas') as HTMLCanvasElement | null;
const statsEl = document.getElementById('range-stats');
const ctx = canvas?.getContext('2d') ?? null;

function spawnBurst(x: number, y: number, color: string, count: number, speed: number, life: number, size: number): void {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.35 + Math.random() * 0.65);
    particles.push({
      x, y,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      age: 0,
      life: life * (0.6 + Math.random() * 0.5),
      color,
      size: size * (0.7 + Math.random() * 0.6),
    });
  }
}

function fireOnce(angleOverride?: number): void {
  const spec = WEAPON_CATALOG[selectedWeapon];
  const angle = angleOverride ?? (Math.random() * 2 - 1) * ((spec.spreadDeg * Math.PI) / 180);
  const v = spec.muzzleVelocity * PX_PER_GRID;
  liveRounds.push({
    weaponId: selectedWeapon,
    x: FIRE_ORIGIN.x + Math.cos(angle) * 16,
    y: FIRE_ORIGIN.y + Math.sin(angle) * 16,
    vx: Math.cos(angle) * v,
    vy: Math.sin(angle) * v,
    traveledGrids: 0,
    maxGrids: maxFlightDistance(spec),
  });
  stats.fired += 1;
  // 炮口火光闪圈
  rings.push({ x: FIRE_ORIGIN.x + 16, y: FIRE_ORIGIN.y, age: 0, life: 0.1, color: PROJECTILE_TRACER_COLORS[selectedWeapon], r: 10 });
}

function pointInRect(x: number, y: number, r: { x: number; y: number; w: number; h: number }): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function applyHit(round: LiveRound, target: RangeTarget): void {
  const spec = WEAPON_CATALOG[round.weaponId];
  const result = evaluateHit(spec, targetDefense, { distance: round.traveledGrids });
  const level: PenetrationLevel = result.penetrationLevel;
  const color = PROJECTILE_TRACER_COLORS[round.weaponId];

  if (level === 'full') {
    stats.full += 1;
    target.hp = Math.max(0, target.hp - result.damage);
    spawnBurst(round.x, round.y, color, 14, 190, 0.32, 2.6);
    spawnBurst(round.x, round.y, '#FEF3C7', 8, 120, 0.22, 2);
    rings.push({ x: round.x, y: round.y, age: 0, life: 0.26, color, r: 26 });
    labels.push({ x: round.x, y: round.y - 10, text: `-${Math.round(result.damage)}`, color, age: 0, life: 0.8 });
  } else if (level === 'partial') {
    stats.partial += 1;
    target.hp = Math.max(0, target.hp - result.damage);
    spawnBurst(round.x, round.y, '#FBBF24', 9, 140, 0.26, 2.2);
    rings.push({ x: round.x, y: round.y, age: 0, life: 0.2, color: '#FBBF24', r: 16 });
    labels.push({ x: round.x, y: round.y - 10, text: `-${Math.round(result.damage)} 半穿`, color: '#FBBF24', age: 0, life: 0.8 });
  } else {
    // 未击穿：弹丸就地消散为装甲碎屑火花，绝不继续飞行
    stats.blocked += 1;
    spawnBurst(round.x, round.y, '#CBD5E1', 10, 110, 0.24, 1.8);
    spawnBurst(round.x, round.y, '#94A3B8', 6, 60, 0.3, 2.4);
    rings.push({ x: round.x, y: round.y, age: 0, life: 0.18, color: '#CBD5E1', r: 13 });
    labels.push({ x: round.x, y: round.y - 10, text: '未击穿 0', color: '#94A3B8', age: 0, life: 0.75 });
  }

  if (target.hp <= 0 && target.respawnAt === 0) {
    target.respawnAt = simTime + 2.6;
    spawnBurst(target.x + target.w / 2, target.y + target.h / 2, '#FB7185', 26, 220, 0.55, 3.2);
    labels.push({ x: target.x + target.w / 2, y: target.y - 8, text: '靶甲击穿击毁!', color: '#FB7185', age: 0, life: 1.2 });
  }
}

function stepSimulation(dt: number): void {
  simTime += dt;

  if (autoFire) {
    fireTimer -= dt;
    const interval = Math.max(0.06, WEAPON_CATALOG[selectedWeapon].fireInterval);
    while (fireTimer <= 0) {
      fireOnce();
      fireTimer += interval;
    }
  }

  for (const t of targets) {
    if (t.respawnAt > 0 && simTime >= t.respawnAt) {
      t.hp = t.maxHp;
      t.respawnAt = 0;
    }
  }

  for (let i = liveRounds.length - 1; i >= 0; i--) {
    const p = liveRounds[i];
    if (!p) continue;
    const speedPx = Math.hypot(p.vx, p.vy);
    const stepGrids = (speedPx * dt) / PX_PER_GRID;
    const subSteps = Math.max(1, Math.ceil((stepGrids * PX_PER_GRID) / 3));

    for (let s = 0; s < subSteps; s++) {
      p.x += (p.vx * dt) / subSteps;
      p.y += (p.vy * dt) / subSteps;
      p.traveledGrids += stepGrids / subSteps;

      // 撞墙即销毁：只生成墙面火花，弹丸立即移除，不改变速度方向
      if (walls.some((w) => pointInRect(p.x, p.y, w))) {
        spawnBurst(p.x, p.y, '#94A3B8', 8, 95, 0.22, 2.0);
        spawnBurst(p.x, p.y, PROJECTILE_TRACER_COLORS[p.weaponId], 4, 70, 0.14, 1.8);
        stats.wallHit += 1;
        liveRounds.splice(i, 1);
        break;
      }

      // 命中存活靶甲：结算后就地消耗弹丸
      const hitTarget = targets.find((t) => t.hp > 0 && pointInRect(p.x, p.y, t));
      if (hitTarget) {
        applyHit(p, hitTarget);
        liveRounds.splice(i, 1);
        break;
      }

      // 超过最长直线飞行距离：弹药失效自毁消散
      if (p.traveledGrids > p.maxGrids) {
        rings.push({ x: p.x, y: p.y, age: 0, life: 0.3, color: '#64748B', r: 14 });
        stats.expired += 1;
        liveRounds.splice(i, 1);
        break;
      }
    }
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const pt = particles[i];
    if (!pt) continue;
    pt.age += dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vx *= 0.94;
    pt.vy *= 0.94;
    if (pt.age >= pt.life) particles.splice(i, 1);
  }
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    if (!r) continue;
    r.age += dt;
    if (r.age >= r.life) rings.splice(i, 1);
  }
  for (let i = labels.length - 1; i >= 0; i--) {
    const l = labels[i];
    if (!l) continue;
    l.age += dt;
    l.y -= 26 * dt;
    if (l.age >= l.life) labels.splice(i, 1);
  }
}

function drawRange(): void {
  if (!ctx) return;
  ctx.fillStyle = '#0A1322';
  ctx.fillRect(0, 0, W, H);

  // 战术网格（1 格 = PX_PER_GRID 像素）
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += PX_PER_GRID) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += PX_PER_GRID) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // 发射位标记
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(FIRE_ORIGIN.x, FIRE_ORIGIN.y, 14, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '11px "Microsoft YaHei", sans-serif';
  ctx.fillText('发射位', FIRE_ORIGIN.x - 16, FIRE_ORIGIN.y + 30);

  // 墙体
  for (const w of walls) {
    ctx.fillStyle = '#16243B';
    ctx.fillRect(w.x, w.y, w.w, w.h);
    ctx.strokeStyle = '#38BDF8';
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(w.x + 0.75, w.y + 0.75, w.w - 1.5, w.h - 1.5);
    ctx.globalAlpha = 1;
  }

  // 靶车（纯几何重甲靶块）
  for (const t of targets) {
    const alive = t.hp > 0;
    ctx.save();
    ctx.globalAlpha = alive ? 1 : 0.22;
    ctx.fillStyle = '#1B2940';
    ctx.strokeStyle = alive ? '#8EA0BA' : '#F87171';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(t.x, t.y, t.w, t.h, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#0B1424';
    ctx.beginPath(); ctx.roundRect(t.x + 14, t.y + 12, t.w - 28, t.h - 26, 4); ctx.fill();
    ctx.fillStyle = '#E2E8F0';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`DEF ${targetDefense}`, t.x + t.w / 2, t.y + t.h / 2 + 2);
    ctx.textAlign = 'left';
    // 血条
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(t.x, t.y - 10, t.w, 5);
    ctx.fillStyle = alive ? '#34D399' : '#F87171';
    ctx.fillRect(t.x, t.y - 10, (t.w * t.hp) / t.maxHp, 5);
    ctx.restore();
  }

  // 弹丸（使用本模块飞行贴图绘制 API）
  for (const p of liveRounds) {
    paintProjectileFlight(ctx, p.weaponId, {
      centerX: p.x,
      centerY: p.y,
      scale: recommendedFlightScale(PX_PER_GRID) * 1.35,
      rotation: Math.atan2(p.vy, p.vx),
      trailScale: 1,
    });
  }

  // 粒子与冲击环
  for (const r of rings) {
    const t = r.age / r.life;
    ctx.strokeStyle = r.color;
    ctx.globalAlpha = 1 - t;
    ctx.lineWidth = 2 * (1 - t) + 0.5;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r * (0.4 + t * 0.9), 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const pt of particles) {
    const t = pt.age / pt.life;
    ctx.fillStyle = pt.color;
    ctx.globalAlpha = 1 - t;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size * (1 - t * 0.6), 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }

  ctx.font = 'bold 13px "Microsoft YaHei", Consolas, sans-serif';
  ctx.textAlign = 'center';
  for (const l of labels) {
    ctx.globalAlpha = Math.max(0, 1 - l.age / l.life);
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x, l.y);
    ctx.globalAlpha = 1;
  }
  ctx.textAlign = 'left';

  if (statsEl) {
    statsEl.textContent =
      `发射 ${stats.fired} ｜ 全穿 ${stats.full} · 半穿 ${stats.partial} · 未击穿消散 ${stats.blocked} ｜ 撞墙销毁 ${stats.wallHit} ｜ 超程失效 ${stats.expired} ｜ 当前靶甲 DEF ${targetDefense}`;
  }
}

// 控件绑定
const wsel = document.getElementById('weapon-select');
wsel?.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest('button');
  if (!btn) return;
  const w = btn.dataset.w as WeaponKind | undefined;
  if (!w || !(w in WEAPON_CATALOG)) return;
  selectedWeapon = w;
  wsel.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
});

const armorSelect = document.getElementById('armor-select') as HTMLSelectElement | null;
armorSelect?.addEventListener('change', () => {
  targetDefense = Number(armorSelect.value);
  for (const t of targets) { t.hp = t.maxHp; t.respawnAt = 0; }
  drawRange();
});

const btnAuto = document.getElementById('btn-auto');
btnAuto?.addEventListener('click', () => {
  autoFire = !autoFire;
  fireTimer = 0;
  btnAuto.textContent = `自动连射：${autoFire ? '开' : '关'}`;
  btnAuto.classList.toggle('primary', autoFire);
});

document.getElementById('btn-burst')?.addEventListener('click', () => {
  const n = selectedWeapon === 'machine-gun' ? 10 : 4;
  for (let i = 0; i < n; i++) {
    setTimeout(() => fireOnce(), i * (selectedWeapon === 'machine-gun' ? 90 : 200));
  }
});

document.getElementById('btn-clear')?.addEventListener('click', () => {
  liveRounds = []; particles = []; rings = []; labels = [];
  stats.fired = 0; stats.full = 0; stats.partial = 0; stats.blocked = 0; stats.wallHit = 0; stats.expired = 0;
  for (const t of targets) { t.hp = t.maxHp; t.respawnAt = 0; }
  drawRange();
});

const chkSlow = document.getElementById('chk-slow') as HTMLInputElement | null;

canvas?.addEventListener('pointerdown', (ev) => {
  const rect = canvas.getBoundingClientRect();
  const sx = ((ev.clientX - rect.left) / rect.width) * W;
  const sy = ((ev.clientY - rect.top) / rect.height) * H;
  const ang = Math.atan2(sy - FIRE_ORIGIN.y, sx - FIRE_ORIGIN.x);
  fireOnce(ang);
});

let lastT = performance.now();
function loop(now: number): void {
  const rawDt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  const dt = rawDt * (chkSlow?.checked ? 0.25 : 1);
  stepSimulation(dt);
  drawRange();
  requestAnimationFrame(loop);
}
drawRange();
requestAnimationFrame(loop);
