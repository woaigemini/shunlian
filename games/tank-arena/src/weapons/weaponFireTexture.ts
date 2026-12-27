/**
 * 武器开炮机械反馈叠加绘制层
 *
 * 在现有武器贴图（paintWeapon，带后坐）之上，按同一套局部坐标变换叠加：
 * - 随枪身后坐的供弹拨轮 / 四膛转轮鼓 / 装填棘轮（不对称亮色标记保证步进转动肉眼可辨）；
 * - 结构变化：枪机往复拉开抛壳窗、立楔炮闩后滑开膛露出余温与推入膛内的弹体、链式装弹机循环传动；
 * - 身管/散热孔热光积累、多瓣星芒炮口焰（逐发形态变化 + 制退器侧喷焰）、抛飞翻滚的黄铜弹壳。
 *
 * 只引用本目录 ./ 模块，与底盘、炮塔逻辑完全无关。
 */

import {
  WEAPON_ANCHOR,
  WEAPON_MODELS,
  weaponMuzzlePoint,
  type WeaponModel,
} from './weaponModel';
import { paintWeapon, WEAPON_PALETTE, rgba, clamp01, type WeaponPaintOptions } from './weaponTexture';
import type { WeaponFireVisualState, EjectedCasingVisual } from './fireFeedback';
import type { WeaponKind } from './types';

function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
}

const TAU = Math.PI * 2;

/* ───────────────────────── 零部件小件绘制 ───────────────────────── */

/** 画一颗钢螺栓 */
function drawBolt(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  circle(ctx, x, y, r);
  ctx.fillStyle = '#C7D3E4';
  ctx.fill();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 0.5;
  ctx.stroke();
}

/**
 * 机枪供弹拨轮（6 齿棘轮 + 1 颗高亮黄铜标记齿 + 3 根不对称角度辐条 + 固定指针缺口）：
 * 每发步进 60°，靠亮色标记齿跳格表现“咔哒”进弹。
 */
function drawFeedSprocket(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, angle: number): void {
  const pal = WEAPON_PALETTE;
  circle(ctx, x, y, R + 0.6);
  ctx.fillStyle = pal.seam;
  ctx.fill();

  // 外齿
  for (let k = 0; k < 6; k += 1) {
    const a = angle + (k * TAU) / 6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    rrect(ctx, R * 0.72, -0.62, R * 0.4, 1.24, 0.3);
    ctx.fillStyle = k === 0 ? pal.brass : pal.ceramicShade;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.45;
    ctx.stroke();
    ctx.restore();
  }

  circle(ctx, x, y, R * 0.86);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 4 根不等间距辐条（打破 6 次旋转对称，转动任何角度都看得出变化）
  for (const off of [0, 1.05, 2.5, 3.95]) {
    const a = angle + off;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.strokeStyle = pal.ceramic;
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(R * 0.22, 0);
    ctx.lineTo(R * 0.7, 0);
    ctx.stroke();
    ctx.restore();
  }

  // 扇区高亮标记（随轮转）
  ctx.beginPath();
  ctx.arc(x, y, R * 0.58, angle - 0.4, angle + 0.4);
  ctx.strokeStyle = '#D8AE54';
  ctx.lineWidth = Math.max(1.0, R * 0.3);
  ctx.stroke();

  drawBolt(ctx, x, y, R * 0.24);
}

/**
 * 四膛转轮鼓（轻炮炮尾）：4 个弹膛孔 + 0 号亮铜弹底 + 一条醒目指针刻臂 + 固定在发射位 (+X) 的外框。
 * 击发后鼓轮步进 90°，指针从朝 +X 变为朝 -Y，肉眼极易识别；固定发射框内弹膛发生“空→实”切换。
 */
function drawRevolverDrum(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  R: number,
  state: WeaponFireVisualState,
): void {
  const pal = WEAPON_PALETTE;
  const angle = state.feedWheelAngle;

  circle(ctx, x, y, R + 0.7);
  ctx.fillStyle = pal.seam;
  ctx.fill();

  // 防滑外齿槽（随鼓轮旋转）
  for (let k = 0; k < 8; k += 1) {
    const a = angle + (k * TAU) / 8;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.strokeStyle = rgba(pal.seam, 0.85);
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(R * 0.78, 0);
    ctx.lineTo(R * 0.98, 0);
    ctx.stroke();
    ctx.restore();
  }

  circle(ctx, x, y, R);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  circle(ctx, x, y, R * 0.78);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 四个弹膛孔（0 号孔带亮铜弹壳底标）
  for (let k = 0; k < 4; k += 1) {
    const a = angle + (k * Math.PI) / 2;
    const px = x + Math.cos(a) * R * 0.47;
    const py = y + Math.sin(a) * R * 0.47;
    circle(ctx, px, py, R * 0.22);
    ctx.fillStyle = k === 0 ? '#D8AE54' : '#8EA0BA';
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    circle(ctx, px, py, R * 0.1);
    ctx.fillStyle = k === 0 ? '#FFF3C4' : pal.seam;
    ctx.fill();
  }

  // 不对称醒目指针臂（亮金/翠绿刻线，从中心指向 0 号弹膛，随鼓轮转 90° 直观可辨）
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = '#FACC15';
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-R * 0.62, 0);
  ctx.lineTo(R * 0.68, 0);
  ctx.stroke();
  ctx.restore();

  drawBolt(ctx, x, y, R * 0.16);

  // 固定在局部 +X 发射位的“上膛指示环”（不随鼓轮转！）
  ctx.save();
  ctx.setLineDash([1.2, 1.0]);
  ctx.beginPath();
  ctx.arc(x + Math.cos(0) * R * 0.47, y + Math.sin(0) * R * 0.47, R * 0.28, 0, TAU);
  ctx.strokeStyle = '#34D399';
  ctx.lineWidth = 0.85;
  ctx.stroke();
  ctx.restore();

  // 膛温余光（鼓轮中心暖光）
  if (state.chamberGlow > 0.03) {
    circle(ctx, x, y, R * 0.85);
    ctx.fillStyle = rgba('#FB923C', state.chamberGlow * 0.16);
    ctx.fill();
  }
}

/** 标准炮立楔式炮闩 + 开膛腔 + 膛内推弹装填动画 */
function drawSlidingBreech(ctx: CanvasRenderingContext2D, state: WeaponFireVisualState): void {
  const pal = WEAPON_PALETTE;
  const open = clamp01(state.breechOpen);

  // 1. 固定于炮尾表面的闩体滑轨框
  rrect(ctx, -23.6, -6.3, 15.2, 12.6, 1.8);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // 上下滑轨亮条
  ctx.fillStyle = rgba(pal.mechanicalLight, 0.8);
  ctx.fillRect(-22.8, -5.6, 13.6, 0.75);
  ctx.fillRect(-22.8, 4.85, 13.6, 0.75);

  // 2. 膛腔开口（右壁固定在 x = -10，随开度向左展开）
  const openW = Math.max(0.4, 12.2 * open);
  const mouthX = -10.0;
  if (open > 0.04) {
    ctx.save();
    rrect(ctx, mouthX - openW, -4.6, openW, 9.2, 1.0);
    ctx.fillStyle = '#050B16';
    ctx.fill();
    ctx.clip();

    // 膛内余温橙光
    if (state.chamberGlow > 0.02) {
      const g = ctx.createRadialGradient(mouthX - openW * 0.5, 0, 0.3, mouthX - openW * 0.5, 0, openW * 0.8);
      g.addColorStop(0, rgba('#FB923C', state.chamberGlow * 0.78));
      g.addColorStop(1, rgba('#FB923C', 0));
      ctx.fillStyle = g;
      ctx.fillRect(mouthX - openW - 1, -5, openW + 2, 10);
    }

    // 装填推入膛内的铜色弹体尾端（chamberLoad 0 → 1 滑入膛腔）
    const load = clamp01(state.chamberLoad);
    if (load > 0.02) {
      const shellW = 8.2;
      const shellCx = -24.5 + 10.5 * load; // 从炮尾左侧推进到膛心 (-14)
      rrect(ctx, shellCx - shellW / 2, -3.7, shellW, 7.4, 1.1);
      ctx.fillStyle = '#D8AE54';
      ctx.fill();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      // 弹壳底缘与弹带暗环
      ctx.fillStyle = '#9E7A32';
      ctx.fillRect(shellCx - shellW / 2 + 0.7, -3.7, 1.2, 7.4);
      ctx.fillRect(shellCx + shellW / 2 - 2.0, -3.7, 1.0, 7.4);
      ctx.fillStyle = 'rgba(255, 244, 200, 0.55)';
      ctx.fillRect(shellCx - shellW / 2 + 0.5, -2.9, shellW - 1, 1.2);
    }
    ctx.restore();

    rrect(ctx, mouthX - openW, -4.6, openW, 9.2, 1.0);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 3. 炮闩滑块本体（开度越大越向左后上方滑出，让出膛口）
  const bx = -15.4 - open * 8.8;
  const by = -open * 4.6;
  const bw = 10.2;
  const bh = 10.6;
  rrect(ctx, bx - bw / 2, by - bh / 2, bw, bh, 1.8);
  ctx.fillStyle = '#C7D3E4';
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 闩体顶部亮棱与底部阴影
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(bx - bw / 2 + 1, by - bh / 2 + 0.8, bw - 2, 1.3);
  ctx.fillStyle = 'rgba(7,16,30,0.25)';
  ctx.fillRect(bx - bw / 2 + 1, by + bh / 2 - 2.0, bw - 2, 1.2);

  // 闩体提把槽与锁栓
  rrect(ctx, bx - 2.6, by - 0.9, 5.2, 1.8, 0.6);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  drawBolt(ctx, bx - 3.4, by + 2.8, 0.75);
  drawBolt(ctx, bx + 3.4, by + 2.8, 0.75);
}

/** 重炮链式装弹机（固定于防盾侧座：双链轮 + 循环链节传动） */
function drawChainFeedMechanism(ctx: CanvasRenderingContext2D, state: WeaponFireVisualState): void {
  const pal = WEAPON_PALETTE;
  const c1x = -23.0;
  const c2x = -10.0;
  // 位于炮尾下沿之外，避免与开膛时的膛温缝重叠
  const cy = 18.0;
  const rS = 4.3;
  const angle = state.feedWheelAngle;

  // 与炮尾下沿相连的安装座（让装弹机与炮尾连成一体）
  rrect(ctx, -18.2, 9.0, 8.4, 5.2, 1.0);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 链条外框（跑道形外轮廓）
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(c1x, cy - rS - 0.8);
  ctx.lineTo(c2x, cy - rS - 0.8);
  ctx.arc(c2x, cy, rS + 0.8, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(c1x, cy + rS + 0.8);
  ctx.arc(c1x, cy, rS + 0.8, Math.PI / 2, (Math.PI * 3) / 2);
  ctx.closePath();
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.clip();

  // 循环链节：上链向 +X、下链向 -X（节距随链轮转角度平移）
  const pitch = 2.3;
  const beltOffset = ((angle * rS) % pitch + pitch) % pitch;
  ctx.fillStyle = pal.ceramicShade;
  for (let i = -4; i < 18; i += 1) {
    const topX = c1x - rS + i * pitch + beltOffset;
    const lowX = c1x - rS + i * pitch - beltOffset + pitch;
    // 上链节向 +X 前进，下链节向 -X 返回，形成真实闭环循环传动
    ctx.fillRect(topX, cy - rS - 0.4, 1.25, 1.3);
    ctx.fillRect(lowX, cy + rS - 0.9, 1.25, 1.3);
  }
  ctx.restore();

  // 两个链轮（带辐条与亮色链销点）
  for (const [idx, cx] of [c1x, c2x].entries()) {
    circle(ctx, cx, cy, rS);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    for (let k = 0; k < 4; k += 1) {
      const a = angle * 1.0 + (k * Math.PI) / 2 + idx * 0.3;
      ctx.strokeStyle = pal.ceramic;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * rS * 0.78, cy + Math.sin(a) * rS * 0.78);
      ctx.stroke();
    }
    // 单颗高亮链销（打破对称）
    circle(ctx, cx + Math.cos(angle) * rS * 0.72, cy + Math.sin(angle) * rS * 0.72, 0.85);
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.45;
    ctx.stroke();

    drawBolt(ctx, cx, cy, 1.05);
  }
}

/* ───────────────────────── 换弹机构工作指示（美术） ───────────────────────── */

/** 各武器换弹机构的局部坐标（母版坐标）：装填进度小环与闭锁闪光都画在这里 */
const RELOAD_INDICATOR_ANCHOR: Readonly<Record<WeaponKind, { x: number; y: number; r: number }>> = {
  'machine-gun': { x: -15.0, y: -3.4, r: 4.0 },
  'light-cannon': { x: -13.5, y: 0, r: 5.0 },
  'standard-cannon': { x: -16.2, y: 0, r: 4.6 },
  'heavy-cannon': { x: -16.5, y: 15.0, r: 5.2 },
};

/**
 * 换弹机构工作指示：装填期间在供弹口 / 炮闩旁画一个很小的进度弧与暖光；
 * 换弹完成瞬间按 reloadFlash 亮一下闭锁白金色闪光与三根短火花。
 * 纯程序化美术，无音频；尺寸刻意很小，只做到“稍微能感觉出来”。
 */
function drawReloadIndicator(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  state: WeaponFireVisualState,
): void {
  const anchor = RELOAD_INDICATOR_ANCHOR[id];
  const flash = clamp01(state.reloadFlash ?? 0);
  const progress = state.isReloading ? clamp01(state.reloadProgress) : 0;
  if (progress <= 0.002 && flash <= 0.01) return;

  ctx.save();
  if (progress > 0.002) {
    // 阶段起点轻微脉动：每 1/4 装填亮一下，让装填有节奏而不是匀速转圈
    const stagePhase = (progress * 4) % 1;
    const blink = 1 - stagePhase;
    const glowR = anchor.r * 1.9;
    const g = ctx.createRadialGradient(anchor.x, anchor.y, 0, anchor.x, anchor.y, glowR);
    g.addColorStop(0, rgba('#FBBF24', 0.16 + 0.2 * blink));
    g.addColorStop(0.5, rgba('#F59E0B', 0.08 + 0.1 * blink));
    g.addColorStop(1, rgba('#F59E0B', 0));
    ctx.fillStyle = g;
    circle(ctx, anchor.x, anchor.y, glowR);
    ctx.fill();

    // 小进度弧
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, anchor.r, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
    ctx.strokeStyle = rgba('#FDE68A', 0.55 + 0.35 * blink);
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.stroke();
    const head = -Math.PI / 2 + TAU * progress;
    circle(ctx, anchor.x + Math.cos(head) * anchor.r, anchor.y + Math.sin(head) * anchor.r, 0.7);
    ctx.fillStyle = '#FFF7C2';
    ctx.fill();
  }

  if (flash > 0.01) {
    // 闭锁落座闪光：白金色径向光 + 三根短火花
    const flashR = anchor.r * (1.3 + 1.1 * flash);
    const g = ctx.createRadialGradient(anchor.x, anchor.y, 0, anchor.x, anchor.y, flashR);
    g.addColorStop(0, rgba('#FFFBEB', 0.9 * flash));
    g.addColorStop(0.45, rgba('#FBBF24', 0.55 * flash));
    g.addColorStop(1, rgba('#FBBF24', 0));
    ctx.fillStyle = g;
    circle(ctx, anchor.x, anchor.y, flashR);
    ctx.fill();
    ctx.strokeStyle = rgba('#FEF3C7', 0.85 * flash);
    ctx.lineWidth = 0.7;
    for (let i = 0; i < 3; i += 1) {
      const a = -Math.PI / 2 + (i - 1) * 0.72;
      ctx.beginPath();
      ctx.moveTo(anchor.x + Math.cos(a) * anchor.r * 0.35, anchor.y + Math.sin(a) * anchor.r * 0.35);
      ctx.lineTo(
        anchor.x + Math.cos(a) * anchor.r * (1.25 + 1.5 * flash),
        anchor.y + Math.sin(a) * anchor.r * (1.25 + 1.5 * flash),
      );
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ───────────────────────── 各武器活动部件组装 ───────────────────────── */

function drawWeaponMovingParts(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  model: WeaponModel,
  state: WeaponFireVisualState,
  recoilShift: number,
): void {
  const pal = WEAPON_PALETTE;

  // 固定于座圈/防盾侧的部件（不随枪管后坐大幅甩动）
  if (id === 'heavy-cannon') {
    drawChainFeedMechanism(ctx, state);
  }

  // 随枪身后坐的活动部件
  ctx.save();
  ctx.translate(-recoilShift, 0);

  if (id === 'machine-gun') {
    // 供弹盖（装填时绕尾端铰链向上掀开，露出受弹口内的黄铜弹链）
    const coverOpen = clamp01(state.breechOpen);
    const hingeX = -19.4;
    const hingeY = -6.2;
    if (coverOpen > 0.02) {
      const slotW = 6.4 * Math.min(1, coverOpen / 0.55);
      rrect(ctx, hingeX + 0.5, -6.3, slotW, 2.6, 0.6);
      ctx.fillStyle = pal.seam;
      ctx.fill();
      ctx.save();
      rrect(ctx, hingeX + 0.5, -6.3, slotW, 2.6, 0.6);
      ctx.clip();
      const beltShift = (((state.feedWheelAngle * 1.15) % 2.0) + 2.0) % 2.0;
      ctx.fillStyle = pal.brass;
      for (let i = -1; i < 5; i += 1) {
        rrect(ctx, hingeX + 1.0 + i * 2.0 + beltShift, -5.8, 1.25, 1.7, 0.35);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(hingeX, hingeY);
    ctx.rotate(-coverOpen * 0.62);
    rrect(ctx, -0.5, -1.75, 7.6, 3.5, 0.9);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = rgba(pal.highlight, 0.5);
    ctx.fillRect(1.0, -1.15, 4.9, 0.65);
    // 盖前端锁扣
    rrect(ctx, 5.3, -1.0, 1.8, 2.0, 0.5);
    ctx.fillStyle = pal.mechanicalLight;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.restore();
    drawBolt(ctx, hingeX, hingeY, 0.85);

    // 抛壳窗开口（随枪机后拉拉开）
    const w = 2.0 + state.boltCycle * 7.2;
    rrect(ctx, -4.5 - w, -6.2, w, 3.2, 0.8);
    ctx.fillStyle = pal.seam;
    ctx.fill();
    ctx.fillStyle = rgba('#D8AE54', 0.35 + 0.5 * state.boltCycle);
    ctx.fillRect(-4.5 - w + 0.6, -4.3, Math.max(0.4, w - 1.2), 0.75);

    // 枪机拉柄（随枪机往复大行程滑动，覆盖原位拉柄块）
    const bx = -6.0 - state.boltCycle * 7.2;
    rrect(ctx, bx - 2.2, -8.4, 4.4, 2.5, 0.7);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = rgba(pal.highlight, 0.6);
    ctx.fillRect(bx - 1.6, -8.05, 3.2, 0.55);

    // 供弹拨弹轮（6 齿 + 不对称辐条与亮铜齿）
    drawFeedSprocket(ctx, -15.0, 5.3, 3.7, state.feedWheelAngle);
  } else if (id === 'light-cannon') {
    // 四膛转轮鼓（随炮身后坐）
    drawRevolverDrum(ctx, -13.5, 0, 6.1, state);

    // 转轮前缘小开膛缝
    if (state.breechOpen > 0.02) {
      const sw = 3.8 * state.breechOpen;
      rrect(ctx, -7.2, -sw / 2, sw + 1.2, sw, 0.6);
      ctx.fillStyle = pal.seam;
      ctx.fill();
    }
  } else if (id === 'standard-cannon') {
    drawSlidingBreech(ctx, state);
  } else if (id === 'heavy-cannon') {
    // 重炮后膛缓冲块额外后坐冲击（在炮尾后端画出震出的钢垫块）
    const kickOut = state.recoil * 2.6;
    rrect(ctx, -28.4 - kickOut, -6.4, 3.4 + kickOut, 12.8, 1.0);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 重炮开膛时膛内膛温缝（炮尾侧下沿）+ 推入膛内的分装弹体
    if (state.breechOpen > 0.05) {
      const bh = 5.5 * state.breechOpen;
      rrect(ctx, -20.5, 7.2, 10.5, bh, 1.0);
      ctx.fillStyle = pal.seam;
      ctx.fill();
      ctx.save();
      rrect(ctx, -20.5, 7.2, 10.5, bh, 1.0);
      ctx.clip();
      ctx.fillStyle = rgba('#FB923C', 0.35 + state.chamberGlow * 0.6);
      ctx.fillRect(-19.5, 7.8, 8.5, Math.max(0.6, bh - 1.2));
      const load = clamp01(state.chamberLoad);
      if (load > 0.02 && bh > 1.4) {
        const shellW = 6.6;
        const shellX = -22.5 + 8.0 * load;
        rrect(ctx, shellX, 7.9, shellW, Math.max(0.8, bh - 1.4), 0.6);
        ctx.fillStyle = '#D8AE54';
        ctx.fill();
        ctx.strokeStyle = pal.seam;
        ctx.lineWidth = 0.6;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255, 244, 200, 0.6)';
        ctx.fillRect(shellX + 0.5, 8.4, shellW - 1.0, Math.max(0.4, bh * 0.22));
      }
      ctx.restore();
    }
  }

  // 身管热积累发光（散热孔或身管热护套槽缝透出暖橙光）
  if (state.heatLevel > 0.02) {
    const heat = state.heatLevel;
    if (model.vents) {
      const v = model.vents;
      for (let i = 0; i < v.count; i += 1) {
        const vx = v.fromX + ((v.toX - v.fromX) * i) / Math.max(1, v.count - 1);
        for (const vy of v.rows) {
          circle(ctx, vx, vy, v.radius * (0.95 + heat * 0.5));
          ctx.fillStyle = rgba(heat > 0.55 ? '#FDBA74' : '#F97316', Math.min(0.95, heat * 1.8));
          ctx.fill();
        }
      }
    }
    for (const band of model.bands) {
      if (band.x < model.mantlet.toX + 2) continue;
      ctx.strokeStyle = rgba('#FB923C', Math.min(0.85, heat * 1.3));
      ctx.lineWidth = 0.85;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(band.x - band.width, side * (band.halfHeight + 0.5));
        ctx.lineTo(band.x + band.width, side * (band.halfHeight + 0.5));
        ctx.stroke();
      }
    }
  }

  // 换弹机构工作指示（供弹口小进度弧 + 闭锁闪光）
  drawReloadIndicator(ctx, id, state);

  ctx.restore();
}

/* ───────────────────────── 弹壳与炮口焰 ───────────────────────── */

function drawCasings(ctx: CanvasRenderingContext2D, casings: readonly EjectedCasingVisual[]): void {
  for (const c of casings) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rotation);
    ctx.globalAlpha = c.alpha;
    rrect(ctx, -c.length / 2, -c.width / 2, c.length, c.width, c.width * 0.28);
    ctx.fillStyle = '#D8AE54';
    ctx.fill();
    ctx.strokeStyle = WEAPON_PALETTE.seam;
    ctx.lineWidth = 0.5;
    ctx.stroke();
    // 底缘暗环与壳身亮条
    ctx.fillStyle = '#9E7A32';
    ctx.fillRect(-c.length / 2 + 0.3, -c.width / 2, Math.max(0.4, c.width * 0.3), c.width);
    ctx.fillStyle = 'rgba(255, 246, 204, 0.75)';
    ctx.fillRect(-c.length * 0.1, -c.width * 0.34, c.length * 0.5, c.width * 0.24);
    ctx.restore();
  }
}

function starPoints(
  cx: number,
  cy: number,
  points: number,
  outerR: number,
  innerR: number,
  stretchX: number,
  rotOffset: number,
): Array<readonly [number, number]> {
  const pts: Array<readonly [number, number]> = [];
  const total = points * 2;
  for (let i = 0; i < total; i += 1) {
    const a = rotOffset + (i * Math.PI) / points;
    const r = i % 2 === 0 ? outerR : innerR;
    // +X 主轴方向拉长，形成向前喷射的焰形星芒
    const x = Math.cos(a) * r * (Math.cos(a) > 0 ? stretchX : 1);
    const y = Math.sin(a) * r;
    pts.push([cx + x, cy + y]);
  }
  return pts;
}

function fillPoly(ctx: CanvasRenderingContext2D, pts: Array<readonly [number, number]>, color: string): void {
  if (!pts.length) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawMuzzleFlash(
  ctx: CanvasRenderingContext2D,
  model: WeaponModel,
  accent: string,
  state: WeaponFireVisualState,
): void {
  const flash = clamp01(state.muzzleFlash);
  if (flash <= 0.01) return;
  const normRecoil = clamp01(state.recoil);
  const m = weaponMuzzlePoint(model, normRecoil);
  const baseHalf = model.muzzleDevice.halfHeight;
  const scaleUnit = Math.max(0.8, baseHalf / 4.0);

  // 每发炮口焰形状轻微跳动（由击发序号确定，不依赖随机数）
  const jitterIdx = state.shotsFired % 4;
  const spreadA = ((state.shotsFired * 37) % 10) * 0.012 - 0.05;
  const outerR = (11 + 13 * flash) * scaleUnit;
  const innerR = outerR * (0.36 + jitterIdx * 0.03);
  const stretch = 1.15 + flash * 0.55;

  // 1. 外圈柔光晕（发光体径向渐变）
  ctx.save();
  const gx = m.x + outerR * 0.35;
  const gr = outerR * 1.5;
  const g = ctx.createRadialGradient(gx, m.y, 0, gx, m.y, gr);
  g.addColorStop(0, rgba('#FDE68A', 0.45 * flash));
  g.addColorStop(0.45, rgba(accent, 0.24 * flash));
  g.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(gx, m.y, gr, 0, TAU);
  ctx.fill();

  // 2. 曳光专属色外层星芒
  fillPoly(
    ctx,
    starPoints(m.x, m.y, 7, outerR, innerR, stretch, spreadA),
    rgba(accent, 0.88),
  );

  // 3. 暖金中层星芒（反相半瓣，形成交错双星结构）
  fillPoly(
    ctx,
    starPoints(m.x, m.y, 5, outerR * 0.72, innerR * 0.55, stretch * 1.08, spreadA + Math.PI / 5),
    rgba('#FBBF24', 0.92),
  );

  // 4. 白炽热核心
  ctx.save();
  ctx.translate(m.x + outerR * 0.2, m.y);
  ctx.scale(1.5, 1);
  circle(ctx, 0, 0, Math.max(1.2, outerR * 0.24));
  ctx.fillStyle = rgba('#FFFFFF', 0.96);
  ctx.fill();
  ctx.restore();

  // 5. 制退器侧喷火舌（轻炮/标准炮/重炮侧喷，重炮最壮观）
  if (model.muzzleDevice.style !== 'compensator') {
    const sideScale = model.muzzleDevice.style === 'heavy' ? 1.6 : 1.0;
    const portX = m.x - (model.muzzleDevice.toX - model.muzzleDevice.fromX) * 0.34;
    const pl = (7 + 10 * flash) * sideScale;
    for (const side of [-1, 1]) {
      const py = m.y + side * (baseHalf - 0.3);
      const pts: Array<readonly [number, number]> = [
        [portX + pl * 0.45, py],
        [portX - pl * 0.35, py + side * pl * 0.85],
        [portX - pl * 0.65, py],
      ];
      fillPoly(ctx, pts, rgba('#FBBF24', 0.9 * flash));
      const ptsInner: Array<readonly [number, number]> = [
        [portX + pl * 0.2, py],
        [portX - pl * 0.3, py + side * pl * 0.55],
        [portX - pl * 0.45, py],
      ];
      fillPoly(ctx, ptsInner, rgba('#FFFFFF', 0.85 * flash));
    }
  }

  ctx.restore();
}

/* ───────────────────────── 主入口 ───────────────────────── */

/**
 * 绘制一把带有开炮机械反馈的武器（在 paintWeapon 之上叠加运动部件、抛壳与炮口焰）。
 * state 由 fireFeedback.ts 的 WeaponFireFeedback.update(dt) 产出。
 */
export function paintWeaponFire(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  state: WeaponFireVisualState,
  options: WeaponPaintOptions = {},
): void {
  const model = WEAPON_MODELS[id];
  // 1. 基础武器本体（含后坐位移）
  paintWeapon(ctx, id, {
    ...options,
    recoil: state.recoil,
  });

  // 2. 同一局部坐标变换叠加活动部件与特效
  const scale = options.scale ?? 1;
  const centerX = options.centerX ?? WEAPON_ANCHOR[0] * scale;
  const centerY = options.centerY ?? WEAPON_ANCHOR[1] * scale;
  const recoilShift = clamp01(state.recoil) * model.recoilTravel;
  const accent = accentForWeapon(id);

  ctx.save();
  ctx.translate(centerX, centerY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  drawWeaponMovingParts(ctx, id, model, state, recoilShift);
  drawCasings(ctx, state.casings);
  if (state.muzzleFlash > 0.01) drawMuzzleFlash(ctx, model, accent, state);

  ctx.restore();
}

function accentForWeapon(id: WeaponKind): string {
  switch (id) {
    case 'machine-gun': return '#a3e635';
    case 'light-cannon': return '#34d399';
    case 'standard-cannon': return '#38bdf8';
    case 'heavy-cannon': return '#fb923c';
  }
}


