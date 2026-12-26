import './lab.css';
import { getWallSpec, type WallSpec } from '../mapTerrain';
import { WEAPON_ACCENT_COLORS, WEAPON_CATALOG, WEAPON_ORDER } from '../weapons/catalog';
import type { WeaponKind } from '../weapons/types';
import {
  WALL_AUDIO_PROFILES,
  WALL_MATERIAL_ORDER,
  WALL_WEAPON_IMPACT,
  classifyWallHitAudio,
  wallDestroyDuration,
  wallHitDuration,
  type WallAudioProfile,
  type WallMaterialKey,
} from '../wallAudio/wallAudio';
import { WallAudioPlayer } from '../wallAudio/wallAudioPlayer';

const W = 440;
const H = 196;
const CX = W / 2;
const WALL_W = 236;
const WALL_X = CX - WALL_W / 2;
const WALL_H = 78;
const WALL_Y = 54;
const GROUND_Y = H - 42;
const TAU = Math.PI * 2;

const UI_ACCENT: Readonly<Record<WallMaterialKey, string>> = {
  wood: '#e0a052',
  'ice-wall': '#7dd3fc',
  sandbag: '#e5c15a',
  brick: '#f87171',
  steel: '#fbbf24',
  rock: '#a8b6c8',
  bastion: '#cbd5e1',
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function formatDamage(v: number): string {
  if (v <= 0) return '0';
  return v >= 10 ? String(Math.round(v)) : v.toFixed(1);
}

interface FxSpark {
  born: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  color: string;
}

interface CrackLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  level: 1 | 2;
}

interface RubbleChunk {
  dx: number;
  dy: number;
  w: number;
  h: number;
  rot: number;
  shade: number;
}

interface WallCard {
  key: WallMaterialKey;
  profile: WallAudioProfile;
  spec: WallSpec;
  accent: string;
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  dpr: number;
  pill: HTMLElement;
  pillText: HTMLElement;
  meterVals: HTMLElement[];
  meterFills: HTMLElement[];
  hitButtons: HTMLButtonElement[];
  destroyButton: HTMLButtonElement;
  hp: number;
  maxHp: number;
  crushed: boolean;
  destroyedAt: number | null;
  lastHitAt: number | null;
  impactX: number;
  impactY: number;
  lastWeaponLabel: string;
  lastDamage: number;
  lastJudgment: string;
  sparks: FxSpark[];
  cracks: CrackLine[];
  rubble: RubbleChunk[];
}

const grid = document.getElementById('wall-grid');
if (!grid) throw new Error('找不到 #wall-grid');
const player = new WallAudioPlayer();
const volumeSlider = document.getElementById('volume-slider') as HTMLInputElement | null;
const volumeVal = document.getElementById('volume-val');
const allDemoBtn = document.getElementById('all-demo-btn') as HTMLButtonElement | null;
const stopAllBtn = document.getElementById('stop-all-btn') as HTMLButtonElement | null;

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

/* ───────────────────────── 卡片构建 ───────────────────────── */

function buildCracks(seed: number): CrackLine[] {
  const rng = mulberry32(seed);
  const lines: CrackLine[] = [];
  for (let i = 0; i < 11; i += 1) {
    let x = WALL_X + 16 + rng() * (WALL_W - 32);
    let y = WALL_Y + 8 + rng() * (WALL_H - 16);
    const level: 1 | 2 = i < 5 ? 1 : 2;
    const count = 2 + Math.floor(rng() * 2);
    for (let k = 0; k < count; k += 1) {
      const ang = rng() * TAU;
      const len = 9 + rng() * 15;
      const nx = clamp(x + Math.cos(ang) * len, WALL_X + 5, WALL_X + WALL_W - 5);
      const ny = clamp(y + Math.sin(ang) * len, WALL_Y + 5, WALL_Y + WALL_H - 5);
      lines.push({ x1: x, y1: y, x2: nx, y2: ny, level });
      x = nx;
      y = ny;
    }
  }
  return lines;
}

function buildRubble(seed: number): RubbleChunk[] {
  const rng = mulberry32(seed);
  const chunks: RubbleChunk[] = [];
  for (let i = 0; i < 16; i += 1) {
    const u = i / 15;
    chunks.push({
      dx: (u * 2 - 1) * (WALL_W * 0.44) + (rng() - 0.5) * 16,
      dy: rng() * 20,
      w: 14 + rng() * 24,
      h: 8 + rng() * 14,
      rot: (rng() - 0.5) * 0.9,
      shade: 0.72 + rng() * 0.5,
    });
  }
  return chunks;
}

function createCard(key: WallMaterialKey, index: number): WallCard {
  const profile = WALL_AUDIO_PROFILES[key];
  const spec = getWallSpec(profile.wallId);
  if (!spec) throw new Error(`缺少墙体规格：${key}`);
  const accent = UI_ACCENT[key];

  const card = document.createElement('article');
  card.className = 'card';
  card.style.setProperty('--accent', accent);
  card.dataset.wall = key;

  const head = document.createElement('div');
  head.className = 'card-head';
  head.innerHTML = `<div class="card-title-wrap"><span class="card-sub">0${index}</span><h3 class="card-title">${profile.label}</h3></div><span class="accent-chip"><i></i>DEF ${spec.defense} / HP ${spec.hp}</span>`;
  const roleEl = document.createElement('div');
  roleEl.className = 'role-line';
  roleEl.textContent = profile.note;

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
  tag.textContent = `${key.toUpperCase()} · ${spec.defense} / ${spec.hp}`;
  stage.append(canvas, pill, tag);

  const meters = document.createElement('div');
  meters.className = 'meters';
  const meterVals: HTMLElement[] = [];
  const meterFills: HTMLElement[] = [];
  for (const label of ['当前耐久', '本次伤害', '判定']) {
    const wrap = document.createElement('div');
    wrap.className = 'meter';
    wrap.innerHTML = `<div class="meter-label"><span>${label}</span><span class="mv">—</span></div><div class="meter-track"><div class="meter-fill"></div></div>`;
    meters.append(wrap);
    meterVals.push(wrap.querySelector<HTMLElement>('.mv')!);
    meterFills.push(wrap.querySelector<HTMLElement>('.meter-fill')!);
  }

  const controls = document.createElement('div');
  controls.className = 'wall-controls';
  const hitButtons: HTMLButtonElement[] = [];
  const hitRow = document.createElement('div');
  hitRow.className = 'btn-row';
  for (const weaponId of WEAPON_ORDER) {
    const weapon = WEAPON_CATALOG[weaponId];
    const btn = makeBtn(weapon.name);
    btn.title = `用${weapon.name}命中该墙体（单发满伤 ${weapon.damage} / 穿深 ${weapon.penetration}）`;
    hitRow.append(btn);
    hitButtons.push(btn);
  }
  const destroyBtn = makeBtn('☄ 摧毁墙体', 'btn-danger');
  const resetBtn = makeBtn('↺ 重置');
  const actionRow = makeRow(destroyBtn, resetBtn);
  controls.append(hitRow, actionRow);

  card.append(head, roleEl, stage, meters, controls);

  const specBox = document.createElement('div');
  specBox.className = 'spec-box';
  specBox.innerHTML = `<strong>破拆发数（0 距离满穿）：</strong>机枪 ${spec.shotsToBreak.machineGun} 发 · 轻炮 ${spec.shotsToBreak.lightCannon} 发 · 标准炮 ${spec.shotsToBreak.standardCannon} 发 · 重炮 ${spec.shotsToBreak.heavyCannon} 发<br /><strong>受击时长：</strong>机枪 ${wallHitDuration(profile.wallId, 'machine-gun').toFixed(2)}s → 重炮 ${wallHitDuration(profile.wallId, 'heavy-cannon').toFixed(2)}s · <strong>摧毁时长：</strong>${wallDestroyDuration(profile.wallId).toFixed(2)}s`;
  card.append(specBox);

  const foot = document.createElement('div');
  foot.className = 'card-foot';
  foot.innerHTML = `<span>BAKED: ${key}-hit-*.wav / ${key}-destroy.wav</span><span>ACOUSTIC · ${key.toUpperCase()}</span>`;
  card.append(foot);

  grid!.append(card);

  const state: WallCard = {
    key,
    profile,
    spec,
    accent,
    el: card,
    canvas,
    ctx,
    dpr,
    pill,
    pillText,
    meterVals,
    meterFills,
    hitButtons,
    destroyButton: destroyBtn,
    hp: spec.hp,
    maxHp: spec.hp,
    crushed: false,
    destroyedAt: null,
    lastHitAt: null,
    impactX: CX,
    impactY: WALL_Y + WALL_H * 0.45,
    lastWeaponLabel: '',
    lastDamage: 0,
    lastJudgment: '—',
    sparks: [],
    cracks: buildCracks(spec.id * 97 + 13),
    rubble: buildRubble(spec.id * 53 + 7),
  };

  hitButtons.forEach((btn, wi) => {
    const weaponId = WEAPON_ORDER[wi];
    btn.addEventListener('click', () => {
      void (async () => {
        await unlockPlayer();
        triggerHit(state, weaponId);
      })();
    });
  });
  destroyBtn.addEventListener('click', () => {
    void (async () => {
      await unlockPlayer();
      triggerDestroy(state, true);
    })();
  });
  resetBtn.addEventListener('click', () => resetCard(state));

  syncCardDom(state);
  return state;
}

/* ───────────────────────── 交互逻辑 ───────────────────────── */

function syncCardDom(c: WallCard): void {
  const ratio = c.maxHp > 0 ? clamp(c.hp / c.maxHp, 0, 1) : 0;
  c.meterVals[0]!.textContent = `${Math.ceil(c.hp)} / ${c.maxHp}`;
  c.meterFills[0]!.style.width = `${ratio * 100}%`;
  c.meterVals[1]!.textContent = c.lastDamage > 0 ? `-${formatDamage(c.lastDamage)}` : '—';
  c.meterFills[1]!.style.width = `${clamp(c.lastDamage / 520, 0, 1) * 100}%`;
  c.meterVals[2]!.textContent = c.lastJudgment;
  c.meterFills[2]!.style.width =
    c.crushed ? '100%' : c.lastJudgment === '击穿' ? '88%' : c.lastJudgment === '部分击穿' ? '56%' : c.lastJudgment === '未击穿' ? '28%' : '0%';

  if (c.crushed) {
    c.pillText.textContent = '已摧毁 · 点「重置」恢复墙体';
    c.pill.classList.add('is-live');
  } else if (c.lastJudgment === '—') {
    c.pillText.textContent = '待机 · 点击武器试听受击';
    c.pill.classList.remove('is-live');
  } else {
    c.pillText.textContent = `${c.lastWeaponLabel} · ${c.lastJudgment} -${formatDamage(c.lastDamage)}`;
    c.pill.classList.add('is-live');
  }
  for (const btn of c.hitButtons) btn.disabled = c.crushed;
  c.destroyButton.disabled = c.crushed;
}

function spawnHitSparks(c: WallCard, now: number, weaponId: WeaponKind): void {
  const wp = WALL_WEAPON_IMPACT[weaponId];
  const count = Math.round(5 + wp.power * 20);
  const weaponColor = WEAPON_ACCENT_COLORS[weaponId];
  for (let i = 0; i < count; i += 1) {
    const ang = Math.random() * TAU;
    const speed = 40 + Math.random() * 200 * (0.4 + wp.power);
    c.sparks.push({
      born: now,
      x: c.impactX + (Math.random() - 0.5) * 18,
      y: c.impactY + (Math.random() - 0.5) * 12,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed - 40 * wp.power,
      life: 0.25 + Math.random() * 0.4,
      size: 1.6 + Math.random() * 2.6 * (0.5 + wp.power),
      color: i % 3 === 0 ? weaponColor : i % 3 === 1 ? c.spec.accentColor : c.accent,
    });
  }
}

function spawnDestroySparks(c: WallCard, now: number): void {
  const colors = [c.spec.color, c.spec.accentColor, c.accent, '#f8fafc'];
  for (let i = 0; i < 46; i += 1) {
    const ang = -Math.PI * (0.08 + Math.random() * 0.84);
    const speed = 50 + Math.random() * 240;
    c.sparks.push({
      born: now,
      x: CX + (Math.random() - 0.5) * WALL_W * 0.8,
      y: WALL_Y + WALL_H * (0.35 + Math.random() * 0.6),
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed - 30,
      life: 0.45 + Math.random() * 0.65,
      size: 2 + Math.random() * 4.5,
      color: colors[i % colors.length]!,
    });
  }
}

function triggerHit(c: WallCard, weaponId: WeaponKind): void {
  if (c.crushed) return;
  const cls = classifyWallHitAudio(c.profile.wallId, weaponId);
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const weapon = WEAPON_CATALOG[weaponId];
  const wi = WEAPON_ORDER.indexOf(weaponId);
  const willDestroy = c.hp - cls.damage <= 1e-9;

  c.lastWeaponLabel = weapon.name;
  c.lastDamage = cls.damage;
  c.impactX = CX + (wi - 1.5) * 32 + (Math.random() - 0.5) * 10;
  c.impactY = WALL_Y + WALL_H * 0.44 + (wi % 2 === 0 ? 10 : -8);

  if (willDestroy) {
    c.hp = 0;
    c.crushed = true;
    c.destroyedAt = now;
    c.lastHitAt = now;
    c.lastJudgment = '摧毁';
    player.playDestroy(c.profile.wallId, 0.95);
    spawnDestroySparks(c, now);
  } else {
    c.hp = Math.max(0, c.hp - cls.damage);
    c.lastHitAt = now;
    c.lastJudgment = cls.blocked ? '未击穿' : cls.penetrated ? '击穿' : '部分击穿';
    player.playHit(
      {
        wallId: c.profile.wallId,
        weaponId,
        damage: cls.damage,
        penetrated: cls.penetrated,
        blocked: cls.blocked,
      },
      1,
    );
    spawnHitSparks(c, now, weaponId);
  }
  syncCardDom(c);
}

function triggerDestroy(c: WallCard, manual: boolean): void {
  if (c.crushed) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  c.hp = 0;
  c.crushed = true;
  c.destroyedAt = now;
  c.lastHitAt = now;
  c.lastDamage = 0;
  c.lastJudgment = manual ? '摧毁（演示）' : '摧毁';
  c.impactX = CX + (Math.random() - 0.5) * 40;
  c.impactY = WALL_Y + WALL_H * 0.5;
  player.playDestroy(c.profile.wallId, 0.95);
  spawnDestroySparks(c, now);
  syncCardDom(c);
}

function resetCard(c: WallCard): void {
  c.hp = c.maxHp;
  c.crushed = false;
  c.destroyedAt = null;
  c.lastHitAt = null;
  c.lastDamage = 0;
  c.lastJudgment = '—';
  c.lastWeaponLabel = '';
  c.sparks = [];
  syncCardDom(c);
}

/* ───────────────────────── 画布舞台绘制 ───────────────────────── */

function drawMinimalPattern(c: WallCard): void {
  const ctx = c.ctx;
  const x0 = WALL_X + 2;
  const y0 = WALL_Y + 2;
  const w = WALL_W - 4;
  const h = WALL_H - 4;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x0, y0, w, h, 6);
  ctx.clip();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.32)';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.2;
  switch (c.key) {
    case 'wood': {
      for (let y = y0 + 14; y < y0 + h; y += 16) {
        ctx.beginPath();
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 + w, y);
        ctx.stroke();
        ctx.fillStyle = 'rgba(60, 32, 8, 0.5)';
        for (let x = x0 + 18; x < x0 + w; x += 42) {
          ctx.beginPath();
          ctx.arc(x, y - 8, 1.6, 0, TAU);
          ctx.fill();
        }
      }
      break;
    }
    case 'ice-wall': {
      for (let i = -3; i < 10; i += 1) {
        ctx.beginPath();
        ctx.moveTo(x0 + i * 34, y0);
        ctx.lineTo(x0 + i * 34 + 40, y0 + h);
        ctx.strokeStyle = 'rgba(255,255,255,0.34)';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x0 + i * 34 + 40, y0);
        ctx.lineTo(x0 + i * 34, y0 + h);
        ctx.strokeStyle = 'rgba(14, 116, 144, 0.25)';
        ctx.stroke();
      }
      break;
    }
    case 'sandbag': {
      for (let row = 0; row < 4; row += 1) {
        const yy = y0 + 9 + row * 18;
        const offset = row % 2 === 0 ? 0 : 15;
        for (let x = x0 + offset - 8; x < x0 + w; x += 32) {
          ctx.fillStyle = 'rgba(122, 91, 24, 0.28)';
          ctx.beginPath();
          ctx.roundRect(x, yy - 6.5, 27, 13, 6.5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 248, 220, 0.3)';
          ctx.stroke();
        }
      }
      break;
    }
    case 'brick': {
      for (let row = 0; row < 5; row += 1) {
        const yy = y0 + row * 16;
        ctx.strokeStyle = 'rgba(248, 200, 180, 0.34)';
        ctx.beginPath();
        ctx.moveTo(x0, yy);
        ctx.lineTo(x0 + w, yy);
        ctx.stroke();
        const offset = row % 2 === 0 ? 0 : 18;
        for (let x = x0 + offset - 18; x < x0 + w; x += 36) {
          ctx.beginPath();
          ctx.moveTo(x, yy);
          ctx.lineTo(x, yy + 16);
          ctx.stroke();
        }
      }
      break;
    }
    case 'steel': {
      ctx.strokeStyle = 'rgba(10, 16, 28, 0.55)';
      for (let x = x0 + w / 2; x < x0 + w; x += w / 2) {
        ctx.beginPath();
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + h);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(x0, y0 + h / 2);
      ctx.lineTo(x0 + w, y0 + h / 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(251, 191, 36, 0.34)';
      ctx.fillRect(x0, y0 + h / 2 - 3, w, 6);
      ctx.fillStyle = 'rgba(169, 190, 219, 0.7)';
      for (let x = x0 + 9; x < x0 + w; x += 22) {
        ctx.beginPath();
        ctx.arc(x, y0 + 9, 1.5, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y0 + h - 9, 1.5, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'rock': {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
      for (let row = 0; row < 4; row += 1) {
        let x = x0;
        let y = y0 + 10 + row * 17;
        ctx.beginPath();
        ctx.moveTo(x, y);
        while (x < x0 + w) {
          x += 24 + ((row * 13 + x) % 22);
          y += ((row * 7 + Math.floor(x)) % 9) - 4;
          ctx.lineTo(Math.min(x, x0 + w), clamp(y, y0 + 2, y0 + h - 2));
        }
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.09)';
      ctx.beginPath();
      ctx.moveTo(x0 + 30, y0);
      ctx.lineTo(x0 + 92, y0);
      ctx.lineTo(x0 + 54, y0 + 34);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'bastion': {
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.5)';
      ctx.lineWidth = 1.4;
      const mid = x0 + w / 2;
      ctx.beginPath();
      ctx.moveTo(mid, y0);
      ctx.lineTo(mid, y0 + h);
      ctx.moveTo(x0, y0 + h / 2);
      ctx.lineTo(x0 + w, y0 + h / 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(30, 41, 59, 0.55)';
      for (const [bx, by] of [
        [x0 + 11, y0 + 11],
        [x0 + w - 11, y0 + 11],
        [x0 + 11, y0 + h - 11],
        [x0 + w - 11, y0 + h - 11],
      ] as const) {
        ctx.beginPath();
        ctx.arc(bx, by, 2.6, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(mid, y0 + h / 2 - 10);
      ctx.lineTo(mid + 10, y0 + h / 2);
      ctx.lineTo(mid, y0 + h / 2 + 10);
      ctx.lineTo(mid - 10, y0 + h / 2);
      ctx.closePath();
      ctx.fillStyle = 'rgba(30, 41, 59, 0.45)';
      ctx.fill();
      break;
    }
  }
  ctx.restore();
}

function drawRubble(c: WallCard, hatch: number): void {
  const ctx = c.ctx;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(CX, GROUND_Y + 4, WALL_W * 0.48, 12, 0, 0, TAU);
  ctx.fill();
  for (let i = 0; i < c.rubble.length; i += 1) {
    const ch = c.rubble[i]!;
    if (i / c.rubble.length > hatch) break;
    const x = CX + ch.dx;
    const y = GROUND_Y - ch.h * 0.5 - ch.dy * 0.55;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ch.rot);
    ctx.fillStyle = c.spec.color;
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.roundRect(-ch.w / 2, -ch.h / 2, ch.w, ch.h, 2.5);
    ctx.fill();
    ctx.fillStyle = ch.shade > 1 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.22)';
    ctx.fillRect(-ch.w / 2, -ch.h / 2, ch.w, Math.max(2, ch.h * 0.28));
    ctx.restore();
  }
  ctx.restore();
}

function drawCard(c: WallCard, now: number): void {
  const ctx = c.ctx;
  ctx.setTransform(c.dpr, 0, 0, c.dpr, 0, 0);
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
  // 地面
  ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.beginPath();
  ctx.moveTo(0, GROUND_Y + 0.5);
  ctx.lineTo(W, GROUND_Y + 0.5);
  ctx.stroke();

  const hitAge = c.lastHitAt !== null ? (now - c.lastHitAt) / 1000 : 99;
  const destroyAge = c.destroyedAt !== null ? (now - c.destroyedAt) / 1000 : 99;
  const hpRatio = c.maxHp > 0 ? clamp(c.hp / c.maxHp, 0, 1) : 0;

  // 震屏
  let shakeAmp = 0;
  if (c.crushed && destroyAge < 0.9) shakeAmp = 5.5 * Math.exp(-destroyAge * 4.2);
  else if (!c.crushed && hitAge < 0.4) shakeAmp = 2.8 * Math.exp(-hitAge * 8);
  ctx.save();
  ctx.translate(Math.sin(now * 0.09) * shakeAmp, Math.cos(now * 0.07) * shakeAmp * 0.7);

  // 材质标签
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.font = '10px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`DEF ${c.spec.defense} · HP ${c.spec.hp} · 受击/摧毁不免疫`, 14, 20);

  if (!c.crushed) {
    // 投影 + 墙体
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.roundRect(WALL_X + 6, WALL_Y + 8, WALL_W, WALL_H, 8);
    ctx.fill();
    ctx.fillStyle = c.spec.color;
    ctx.beginPath();
    ctx.roundRect(WALL_X, WALL_Y, WALL_W, WALL_H, 7);
    ctx.fill();
    ctx.strokeStyle = c.accent;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    drawMinimalPattern(c);
    // 裂纹随耐久下降递增
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(WALL_X + 2, WALL_Y + 2, WALL_W - 4, WALL_H - 4, 6);
    ctx.clip();
    for (const line of c.cracks) {
      if (line.level === 2 && hpRatio >= 0.33) continue;
      if (line.level === 1 && hpRatio >= 0.66) continue;
      ctx.strokeStyle = 'rgba(8, 12, 20, 0.82)';
      ctx.lineWidth = line.level === 2 ? 2.1 : 1.5;
      ctx.beginPath();
      ctx.moveTo(line.x1, line.y1);
      ctx.lineTo(line.x2, line.y2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(line.x1 + 1, line.y1 + 1);
      ctx.lineTo(line.x2 + 1, line.y2 + 1);
      ctx.stroke();
    }
    ctx.restore();
    // 受击白闪
    if (hitAge < 0.22) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(1 - hitAge / 0.22) * 0.45})`;
      ctx.beginPath();
      ctx.roundRect(WALL_X, WALL_Y, WALL_W, WALL_H, 7);
      ctx.fill();
    }
    // 受击冲击环
    if (hitAge < 0.45) {
      const weaponId = c.lastWeaponLabel
        ? (WEAPON_ORDER.find((id) => WEAPON_CATALOG[id].name === c.lastWeaponLabel) ?? 'standard-cannon')
        : 'standard-cannon';
      const power = WALL_WEAPON_IMPACT[weaponId].power;
      const radius = 5 + hitAge * (120 + 130 * power);
      ctx.strokeStyle = WEAPON_ACCENT_COLORS[weaponId];
      ctx.globalAlpha = Math.max(0, 1 - hitAge / 0.45);
      ctx.lineWidth = 1.5 + power * 2;
      ctx.beginPath();
      ctx.arc(c.impactX, c.impactY, radius, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 顶部小血条
    const bw = WALL_W;
    ctx.fillStyle = 'rgba(7, 12, 23, 0.75)';
    ctx.fillRect(WALL_X, WALL_Y - 12, bw, 5);
    ctx.fillStyle = hpRatio > 0.5 ? '#4ade80' : hpRatio > 0.25 ? '#fbbf24' : '#fb7185';
    ctx.fillRect(WALL_X, WALL_Y - 12, bw * hpRatio, 5);
  } else {
    // 塌毁：冲击闪光 + 废墟
    if (destroyAge < 0.35) {
      ctx.fillStyle = `rgba(255, 245, 220, ${Math.max(0, 1 - destroyAge / 0.35) * 0.5})`;
      ctx.fillRect(WALL_X, WALL_Y, WALL_W, WALL_H);
    }
    if (destroyAge < 0.7) {
      const radius = 10 + destroyAge * 260;
      ctx.strokeStyle = c.accent;
      ctx.globalAlpha = Math.max(0, 1 - destroyAge / 0.7);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(CX, WALL_Y + WALL_H * 0.5, radius, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    // 扬尘
    if (destroyAge < 1.1) {
      const u = destroyAge / 1.1;
      const dustR = 40 + u * 130;
      ctx.fillStyle = `rgba(203, 213, 225, ${Math.max(0, 0.22 * (1 - u))})`;
      ctx.beginPath();
      ctx.ellipse(CX, GROUND_Y - 14, dustR, dustR * 0.34, 0, 0, TAU);
      ctx.fill();
    }
    drawRubble(c, clamp((destroyAge - 0.03) / 0.28, 0, 1));
  }

  // 碎屑火花
  c.sparks = c.sparks.filter((s) => now - s.born < s.life * 1000);
  for (const s of c.sparks) {
    const t = (now - s.born) / 1000;
    const x = s.x + s.vx * t;
    const y = s.y + s.vy * t + 260 * t * t;
    ctx.globalAlpha = Math.max(0, 1 - t / s.life);
    ctx.fillStyle = s.color;
    ctx.fillRect(x - s.size / 2, y - s.size / 2, s.size, s.size);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

/* ───────────────────────── 全局控制与演示 ───────────────────────── */

const cards: WallCard[] = [];
for (let i = 0; i < WALL_MATERIAL_ORDER.length; i += 1) {
  cards.push(createCard(WALL_MATERIAL_ORDER[i]!, i + 1));
}

if (volumeSlider && volumeVal) {
  volumeSlider.addEventListener('input', () => {
    const v = Number(volumeSlider.value);
    volumeVal.textContent = `${Math.round(v * 100)}%`;
    player.setMasterVolume(v);
  });
}

let demoToken = 0;
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function runAllDemo(): Promise<void> {
  const token = ++demoToken;
  await unlockPlayer();
  player.stopAll();
  for (const c of cards) resetCard(c);
  if (allDemoBtn) allDemoBtn.textContent = '⏹ 停止演示';
  for (const c of cards) {
    if (token !== demoToken) break;
    c.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    triggerHit(c, 'standard-cannon');
    await sleep(430);
    if (token !== demoToken) break;
    triggerDestroy(c, false);
    await sleep(Math.max(650, wallDestroyDuration(c.profile.wallId) * 1000 * 0.82));
  }
  if (token === demoToken) {
    if (allDemoBtn) allDemoBtn.textContent = '▶ 依次试听全部 7 种墙体（受击 → 摧毁）';
  }
}

allDemoBtn?.addEventListener('click', () => {
  if (demoToken > 0 && allDemoBtn.textContent?.startsWith('⏹')) {
    demoToken += 1;
    player.stopAll();
    allDemoBtn.textContent = '▶ 依次试听全部 7 种墙体（受击 → 摧毁）';
    return;
  }
  void runAllDemo();
});

stopAllBtn?.addEventListener('click', () => {
  demoToken += 1;
  player.stopAll();
  if (allDemoBtn) allDemoBtn.textContent = '▶ 依次试听全部 7 种墙体（受击 → 摧毁）';
});

function frame(now: number): void {
  for (const c of cards) drawCard(c, now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 供调试：暴露当前卡片状态（不影响正常试听）
(window as unknown as { __wallAudioLab?: unknown }).__wallAudioLab = { cards, player };
