/**
 * 墙体受击 / 摧毁美术预览页（wall-fx-preview.html）
 *
 * 7 张材质卡片：实时演示「受击碎屑 + 弹痕 + 受损贴图切换 → 摧毁崩塌 + 残骸贴花」。
 * - 点击墙体（或按「受击」）用当前选中的武器打一发：按真实 evaluateHit 扣血，跨过 2/3、1/3 阈值时墙体换受损贴图；
 * - 「摧毁」直接打空剩余 HP，播放材质专属崩塌特效并留下永久残骸贴花；
 * - 「修复」重置该卡片（清空弹痕 / 残骸 / 粒子，墙体回满血）。
 */

import './preview.css';
import { WALL_ART_MODELS } from '../mapArt/mapArtModel';
import {
  TEXTURED_GROUND_CELLS,
  getGroundTile,
  makeWorldPattern,
  paintTexturedWalls,
} from '../mapArt/texturedMap';
import { WALL_FX_KEYS, WALL_FX_PROFILES, WALL_HIT_WEAPON_POWER, type WallFxKey } from '../mapArt/wallFxModel';
import { WallFxController } from '../mapArt/wallFx';
import { paintWallFxGround, paintWallFxOverlay } from '../mapArt/wallFxPaint';
import { WEAPON_CATALOG, WEAPON_ORDER, weaponAccentColor } from '../weapons/catalog';
import { evaluateHit } from '../weapons/formulas';
import type { WeaponKind } from '../weapons/types';
import { getWallSpec, type BiomeId } from '../mapTerrain';
import type { MapWall } from '../mapModel';

const CELL = 22;
const STAGE_W = 380;
const STAGE_H = 176;
/** 舞台世界格尺寸（与真实地图同一套「世界格」口径：墙厚 / 纹样行高 / 落影 / 描边都按世界格绘制） */
const WORLD_W = STAGE_W / CELL;
const WORLD_H = STAGE_H / CELL;
const WALL_LEN = 10.2;
const WALL_CX = WORLD_W / 2;
const WALL_CY = WORLD_H / 2;

/** 与真实地图世界厚度同阶（地图设计格 × 2.625：木栅栏 2.36–2.63 / 砖墙 2.89–3.4 / 岩石 3.3–5.8） */
const WALL_THICKNESS: Readonly<Record<WallFxKey, number>> = {
  wood: 2.45,
  'ice-wall': 2.7,
  sandbag: 2.9,
  brick: 2.9,
  steel: 3.1,
  rock: 3.5,
  bastion: 3.25,
};

/** 每种材质放在相衬的主题地面上，便于观察墙体与地形的自然融合 */
const WALL_BIOME: Readonly<Record<WallFxKey, BiomeId>> = {
  wood: 'plains',
  'ice-wall': 'snow',
  sandbag: 'desert',
  brick: 'city',
  steel: 'volcano',
  rock: 'volcano',
  bastion: 'future',
};

interface Card {
  key: WallFxKey;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  controller: WallFxController;
  hp: number;
  maxHp: number;
  defense: number;
  alive: boolean;
  weapon: WeaponKind;
  hud: HTMLElement;
  buttons: HTMLButtonElement[];
  wallGeometry: MapWall & { shape: 'capsule' };
  groundPattern: CanvasPattern | null;
}

const cards: Card[] = [];
const grid = document.getElementById('wfx-grid');
if (!grid) throw new Error('缺少 #wfx-grid');

function drawCard(card: Card): void {
  const { ctx } = card;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, STAGE_W, STAGE_H);

  // ① 真实主题地面贴图（与地图同源：每张 256 贴图覆盖 7 世界格）
  ctx.save();
  ctx.scale(CELL, CELL);
  if (card.groundPattern) {
    ctx.fillStyle = card.groundPattern;
  } else {
    ctx.fillStyle = '#1a2333';
  }
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  ctx.restore();

  // ② 墙体本体：与战斗底图完全相同的渲染路径（材质描边 / 端头形态 / 落影 / 受光棱光 / 三档受损贴图）
  if (card.alive) {
    const level = card.controller.damageLevelOf(card.wallGeometry.id);
    const damageMap = new Map<string, 0 | 1 | 2>([[card.wallGeometry.id, level]]);
    ctx.save();
    ctx.scale(CELL, CELL);
    paintTexturedWalls(ctx, [card.wallGeometry], {
      shadow: true,
      outline: true,
      accent: true,
      wallDamage: damageMap,
    });
    ctx.restore();
  }

  // ③ 墙体受击 / 摧毁美术：地面层（残骸贴花 + 弹痕）→ 顶层（闪光 / 冲击环 / 碎屑 / 烟尘 / 火星）
  const snapshot = card.controller.snapshot();
  paintWallFxGround(ctx, snapshot, CELL);
  paintWallFxOverlay(ctx, snapshot, CELL);

  // 状态读数
  const level = card.controller.damageLevelOf(card.wallGeometry.id);
  card.hud.innerHTML = card.alive
    ? `HP <b>${Math.ceil(card.hp)}</b> / ${card.maxHp} · 贴图档位 <b>${level === 0 ? '完好' : level === 1 ? '受损' : '濒毁'}</b> · 弹痕 <b>${card.controller.hitMarksOfWall(card.wallGeometry.id)}</b> · 粒子 <b>${snapshot.particles.length}</b>`
    : `已摧毁 · 残骸贴花 <b>${card.controller.hasRubble(card.wallGeometry.id) ? '已留下' : '无'}</b> · 粒子 <b>${snapshot.particles.length}</b>`;
}

function hitCard(card: Card, xCells: number, yCells: number, dirX: number, dirY: number, weapon: WeaponKind = card.weapon): void {
  if (!card.alive) return;
  const hit = evaluateHit(WEAPON_CATALOG[weapon], card.defense, { distance: 0 });
  const damage = Math.max(0, Number.isFinite(hit.damage) ? hit.damage : 0);
  card.hp = Math.max(0, card.hp - damage);
  if (card.hp <= 0) {
    card.alive = false;
    card.controller.registerDestroyed({
      wallId: card.wallGeometry.id,
      wallType: card.wallGeometry.wallId,
      wall: card.wallGeometry,
      x: xCells,
      y: yCells,
      dirX,
      dirY,
      weaponId: weapon,
    });
    return;
  }
  card.controller.registerHit({
    wallId: card.wallGeometry.id,
    wallType: card.wallGeometry.wallId,
    weaponId: weapon,
    x: xCells,
    y: yCells,
    dirX,
    dirY,
    damage,
    hpAfter: card.hp,
    maxHp: card.maxHp,
  });
}

function resetCard(card: Card): void {
  card.hp = card.maxHp;
  card.alive = true;
  card.controller.reset();
  card.buttons.forEach((b) => b.classList.toggle('is-active', b.dataset.weapon === card.weapon));
}

function buildCard(key: WallFxKey): void {
  const model = WALL_ART_MODELS[key];
  const profile = WALL_FX_PROFILES[key];
  const spec = getWallSpec(model.wallId);
  const card = document.createElement('article');
  card.className = 'wfx-card';
  card.style.setProperty('--c', model.accentColor);

  const head = document.createElement('div');
  head.className = 'wfx-head';
  head.innerHTML = `<div><h3>${profile.name}</h3><span class="wfx-key">${key} · DEF ${spec?.defense ?? '-'} / HP ${spec?.hp ?? '-'}</span></div><span class="wfx-tag">受击：${profile.hit.markKind}</span>`;

  const canvas = document.createElement('canvas');
  canvas.width = STAGE_W;
  canvas.height = STAGE_H;
  canvas.className = 'wfx-stage';
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 上下文');

  const wallGeometry: MapWall & { shape: 'capsule' } = {
    id: `preview-${key}`,
    wallId: model.wallId,
    shape: 'capsule',
    x1: WALL_CX - WALL_LEN / 2,
    y1: WALL_CY,
    x2: WALL_CX + WALL_LEN / 2,
    y2: WALL_CY,
    thickness: WALL_THICKNESS[key],
  };
  const groundPattern = makeWorldPattern(ctx, getGroundTile(WALL_BIOME[key]), TEXTURED_GROUND_CELLS);

  const controller = new WallFxController({ seed: 1000 + model.wallId * 977 });
  const cardObj: Card = {
    key,
    canvas,
    ctx,
    controller,
    hp: spec?.hp ?? 1000,
    maxHp: spec?.hp ?? 1000,
    defense: spec?.defense ?? 200,
    alive: true,
    weapon: 'standard-cannon',
    hud: document.createElement('div'),
    buttons: [],
    wallGeometry,
    groundPattern,
  };

  const controls = document.createElement('div');
  controls.className = 'wfx-controls';
  for (const weaponId of WEAPON_ORDER) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = WEAPON_CATALOG[weaponId].name;
    btn.dataset.weapon = weaponId;
    btn.style.setProperty('--wc', weaponAccentColor(weaponId));
    btn.classList.toggle('is-active', weaponId === cardObj.weapon);
    btn.addEventListener('click', () => {
      cardObj.weapon = weaponId;
      cardObj.buttons.forEach((b) => b.classList.toggle('is-active', b === btn));
    });
    cardObj.buttons.push(btn);
    controls.append(btn);
  }
  const hitBtn = document.createElement('button');
  hitBtn.type = 'button';
  hitBtn.className = 'wfx-action';
  hitBtn.textContent = '受击';
  hitBtn.addEventListener('click', () => {
    const a = Math.random() * Math.PI * 2;
    hitCard(
      cardObj,
      WALL_CX + (Math.random() - 0.5) * WALL_LEN * 0.65,
      WALL_CY + (Math.random() - 0.5) * wallGeometry.thickness * 0.5,
      Math.cos(a),
      Math.sin(a),
    );
  });
  const destroyBtn = document.createElement('button');
  destroyBtn.type = 'button';
  destroyBtn.className = 'wfx-action wfx-danger';
  destroyBtn.textContent = '摧毁';
  destroyBtn.addEventListener('click', () => {
    if (!cardObj.alive) return;
    cardObj.hp = 0;
    cardObj.alive = false;
    cardObj.controller.registerDestroyed({
      wallId: wallGeometry.id,
      wallType: wallGeometry.wallId,
      wall: wallGeometry,
      x: WALL_CX + (Math.random() - 0.5) * WALL_LEN * 0.45,
      y: WALL_CY,
      dirX: 1,
      dirY: 0,
      weaponId: 'heavy-cannon',
    });
  });
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'wfx-action';
  resetBtn.textContent = '修复';
  resetBtn.addEventListener('click', () => resetCard(cardObj));
  controls.append(hitBtn, destroyBtn, resetBtn);

  canvas.addEventListener('pointerdown', (ev) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * WORLD_W;
    const y = ((ev.clientY - rect.top) / rect.height) * WORLD_H;
    const fromLeft = x < WALL_CX ? 1 : -1;
    hitCard(cardObj, x, y, fromLeft, (Math.random() - 0.5) * 0.25);
  });

  cardObj.hud.className = 'wfx-hud';
  card.append(head, canvas, controls, cardObj.hud);
  grid!.append(card);
  cards.push(cardObj);
}

for (const key of WALL_FX_KEYS) buildCard(key);

let last = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  for (const card of cards) {
    card.controller.update(dt);
    drawCard(card);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// 暴露给调试 / 截图脚本
(window as unknown as { __wallFxPreview?: unknown }).__wallFxPreview = {
  cards,
  hitCard,
  WALL_HIT_WEAPON_POWER,
};
