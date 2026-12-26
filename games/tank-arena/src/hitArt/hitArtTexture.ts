/**
 * 坦克受击程序化贴图层（Canvas 2D，64 × 64 母版，默认 256 × 256 @4× 输出）
 *
 * 与 hitArtModel 的模型一一对应，沿用底盘 / 武器 / 基地 / 爆炸同一套「精密沙盘」视觉语言：
 * 实色填充 + 深缝描边 + 内侧高光；只有辉光、尘土、烟与余烬使用柔和径向渐变。
 *
 * 提供以下绘制 API：
 * - paintHitImpact：受击爆点（penetrate 击穿 / deflect 未击穿跳弹 / wall 墙体命中），
 *   rotation = 炮弹入射方向（deflect 的弹开火花束朝 -X 反向拉长）；
 * - paintHitMarker：准星命中标记（penetrate / deflect / kill）；
 * - paintHitDirection：受击方向指示（+X 指向攻击来源方向）；
 * - paintTankHitFlash：坦克受击闪白叠加（加色径向闪，我方受击偏玫红 / 敌方受击偏暖白）；
 * - paintDamageVignette：屏幕受击红晕（屏幕空间四边渐入）；
 * - renderHitImpactCanvas / renderHitMarkerCanvas / renderHitDirectionCanvas / renderHitSpriteCanvas：
 *   浏览器环境渲染透明底 RGBA 画布（供烘焙与预览使用）。
 *
 * 只引用本目录 ./hitArtModel，不触碰整合版 / 渲染 / 音频。
 */

import {
  HIT_ART_ANCHOR,
  HIT_ART_DIRECTION,
  HIT_ART_IMPACTS,
  HIT_ART_MASTER_SIZE,
  HIT_ART_MARKERS,
  HIT_ART_PALETTE,
  HIT_ART_TEXTURE_SCALE,
  HIT_ART_TEXTURE_SIZE,
  type HitArtKind,
  type HitArtSpriteKey,
  type HitImpactModel,
  type HitMarkerKind,
  type HitMarkerModel,
} from './hitArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const P = HIT_ART_PALETTE;

export const HIT_ART_TEXTURE_META = {
  masterSize: HIT_ART_MASTER_SIZE,
  anchor: { x: HIT_ART_ANCHOR[0], y: HIT_ART_ANCHOR[1] },
  pixels: HIT_ART_TEXTURE_SIZE,
  scale: HIT_ART_TEXTURE_SCALE,
} as const;

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径（残片 / 碎屑） */
function chamferBoxPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  cut: number,
): void {
  const x = cx - halfW;
  const y = cy - halfH;
  const w = halfW * 2;
  const h = halfH * 2;
  const c = Math.max(0, Math.min(cut, w * 0.48, h * 0.48));
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

/** 锯齿爆闪轮廓（spikes 个外尖角 + 内凹角交替） */
function burstPoints(spikes: number, outer: number, inner: number, phase: number, jitter: number, rng: () => number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const n = spikes * 2;
  for (let i = 0; i < n; i += 1) {
    const a = phase + (i / n) * TAU;
    const base = i % 2 === 0 ? outer : inner;
    const r = Math.max(0.2, base * (1 + (rng() - 0.5) * jitter));
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

function polygonPath(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<readonly [number, number]>): void {
  ctx.beginPath();
  if (pts.length === 0) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function fillBurst(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<readonly [number, number]>,
  radius: number,
  stops: ReadonlyArray<readonly [number, string]>,
  seamColor: string,
  seamWidth: number,
  seamAlpha: number,
): void {
  ctx.save();
  polygonPath(ctx, pts);
  const g = ctx.createRadialGradient(0, 0, radius * 0.06, 0, 0, radius * 1.02);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  ctx.fillStyle = g;
  ctx.fill();
  if (seamAlpha > 0.01) {
    polygonPath(ctx, pts);
    ctx.strokeStyle = rgba(seamColor, seamAlpha);
    ctx.lineWidth = seamWidth;
    ctx.lineJoin = 'miter';
    ctx.stroke();
  }
  ctx.restore();
}

/** 四段式小环（间隙落在十字方向）：深缝底描边 + 主色弧 + 内圈高光 + 十字短刻度 */
function paintSegmentedRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  width: number,
  alpha: number,
  color: string,
  light: string,
  tickLen: number,
): void {
  if (radius <= 0.5 || alpha <= 0.001) return;
  ctx.save();
  ctx.lineCap = 'round';
  const span = (90 - 16) * DEG;
  for (let k = 0; k < 4; k += 1) {
    const center = (k * 90 + 45) * DEG;
    const a0 = center - span / 2;
    const a1 = center + span / 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, a0, a1);
    ctx.strokeStyle = rgba(P.seam, 0.82 * alpha);
    ctx.lineWidth = width + 1.7;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius, a0, a1);
    ctx.strokeStyle = rgba(color, alpha);
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius, a0, a1);
    ctx.strokeStyle = rgba(light, 0.9 * alpha);
    ctx.lineWidth = Math.max(0.5, width * 0.32);
    ctx.stroke();
  }
  if (tickLen > 0.2) {
    for (let k = 0; k < 4; k += 1) {
      const a = k * 90 * DEG;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(ca * (radius - tickLen), sa * (radius - tickLen));
      ctx.lineTo(ca * (radius + tickLen), sa * (radius + tickLen));
      ctx.strokeStyle = rgba(P.seam, 0.8 * alpha);
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ca * (radius - tickLen), sa * (radius - tickLen));
      ctx.lineTo(ca * (radius + tickLen), sa * (radius + tickLen));
      ctx.strokeStyle = rgba(light, 0.95 * alpha);
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** 单颗火花：深缝底描边 + 主色线 + 端点亮珠（外抛方向 angle） */
function paintSpark(
  ctx: CanvasRenderingContext2D,
  angle: number,
  fromR: number,
  toR: number,
  width: number,
  color: string,
  light: string,
  alpha: number,
): void {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(ca * fromR, sa * fromR);
  ctx.lineTo(ca * toR, sa * toR);
  ctx.strokeStyle = rgba(P.seam, 0.7 * alpha);
  ctx.lineWidth = width + 1.3;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ca * fromR, sa * fromR);
  ctx.lineTo(ca * toR, sa * toR);
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(ca * fromR, sa * fromR);
  ctx.lineTo(ca * (fromR + (toR - fromR) * 0.7), sa * (fromR + (toR - fromR) * 0.7));
  ctx.strokeStyle = rgba(light, 0.85 * alpha);
  ctx.lineWidth = Math.max(0.5, width * 0.36);
  ctx.stroke();
  // 端点火星珠
  const ex = ca * toR;
  const ey = sa * toR;
  const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, width * 2.4);
  g.addColorStop(0, rgba(light, 0.95 * alpha));
  g.addColorStop(0.45, rgba(color, 0.55 * alpha));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  circlePath(ctx, ex, ey, width * 2.4);
  ctx.fill();
  ctx.restore();
}

/** 残片 / 碎屑：切角小块 + 深缝描边 + 内侧高光 */
function paintChip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  rotation: number,
  tone: string,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;
  chamferBoxPath(ctx, 0, 0, size + 0.55, size * 0.62 + 0.55, size * 0.4);
  ctx.fillStyle = P.seam;
  ctx.fill();
  chamferBoxPath(ctx, 0, 0, size, size * 0.62, size * 0.32);
  ctx.fillStyle = tone;
  ctx.fill();
  ctx.strokeStyle = rgba(P.highlight, 0.5);
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(-size * 0.6, -size * 0.3);
  ctx.lineTo(size * 0.34, -size * 0.3);
  ctx.stroke();
  ctx.restore();
}

/* ───────────────────────── 受击爆点 ───────────────────────── */

function paintPenetrateLocal(ctx: CanvasRenderingContext2D, model: HitImpactModel, t: number): void {
  const rng = mulberry32(0x51a7c0de);
  const grow = 0.94 + 0.18 * t;
  const B = model.burstRadius * grow;

  // 1. 外晕（白热 → 橙 → 透明）
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, B * 1.8);
  glow.addColorStop(0, rgba(P.coreHot, 0.62));
  glow.addColorStop(0.32, rgba(P.fireMid, 0.38));
  glow.addColorStop(0.68, rgba(P.fire, 0.2));
  glow.addColorStop(1, rgba(P.fireDeep, 0));
  ctx.fillStyle = glow;
  circlePath(ctx, 0, 0, B * 1.8);
  ctx.fill();

  // 2. 四段破甲环
  paintSegmentedRing(ctx, model.ringRadius * (0.86 + 0.36 * t), 2.4, 0.95, P.fire, P.fireLight, 3.2);

  // 3. 外爆闪（锯齿星爆：白热 → 亮黄 → 橙 → 深橙）
  const outer = burstPoints(model.spikeCount, B, B * 0.6, 0.22, 0.24, rng);
  fillBurst(
    ctx,
    outer,
    B,
    [
      [0, rgba(P.coreHot, 0.98)],
      [0.3, P.flash],
      [0.56, P.fireMid],
      [0.8, P.fire],
      [1, P.fireDeep],
    ],
    '#3A1108',
    1.05,
    0.78,
  );

  // 4. 内爆闪
  const inner = burstPoints(Math.max(4, model.spikeCount - 2), B * 0.56, B * 0.32, 0.7, 0.22, rng);
  fillBurst(
    ctx,
    inner,
    B * 0.56,
    [
      [0, P.coreHot],
      [0.55, P.flash],
      [1, P.fireLight],
    ],
    P.fireDeep,
    0.7,
    0.3,
  );

  // 5. 白热核心
  const coreR = B * 0.3;
  const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.6);
  cg.addColorStop(0, rgba(P.coreHot, 0.98));
  cg.addColorStop(0.55, rgba(P.flash, 0.72));
  cg.addColorStop(1, rgba(P.flash, 0));
  ctx.fillStyle = cg;
  circlePath(ctx, 0, 0, coreR * 1.6);
  ctx.fill();
  circlePath(ctx, 0, 0, coreR * 0.72);
  ctx.fillStyle = P.coreHot;
  ctx.fill();

  // 6. 熔融火花（全向放射）
  for (let i = 0; i < model.sparks; i += 1) {
    const a = (i / model.sparks) * TAU + (rng() - 0.5) * 0.34;
    const to = B * (1.2 + rng() * 0.34);
    paintSpark(ctx, a, B * 0.42, Math.min(to, 27.5), 1.35, i % 3 === 0 ? P.fireLight : P.ember, P.flash, 0.95);
  }

  // 7. 陶瓷 / 机械破片
  const tones = [P.ceramic, P.ceramicShade, P.mechanicalHi, P.mechanicalLight];
  for (let i = 0; i < model.shards; i += 1) {
    const a = (i / model.shards) * TAU + (rng() - 0.5) * 0.7 + 0.3;
    const dist = Math.min(25, B * (1.08 + rng() * 0.34));
    paintChip(ctx, Math.cos(a) * dist, Math.sin(a) * dist, 1.6 + rng() * 1.0, a + rng() * TAU, tones[i % tones.length], 0.96);
  }
}

function paintDeflectLocal(ctx: CanvasRenderingContext2D, model: HitImpactModel, t: number): void {
  const rng = mulberry32(0x7def1ec7);
  const grow = 0.94 + 0.18 * t;
  const B = model.burstRadius * grow;

  // 1. 冷白外晕
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, B * 2.0);
  glow.addColorStop(0, rgba(P.deflectCore, 0.55));
  glow.addColorStop(0.36, rgba(P.deflectLight, 0.32));
  glow.addColorStop(0.72, rgba(P.deflect, 0.18));
  glow.addColorStop(1, rgba(P.deflectDeep, 0));
  ctx.fillStyle = glow;
  circlePath(ctx, 0, 0, B * 2.0);
  ctx.fill();

  // 2. 反向弹开尾迹（沿 -X 拉长的冷色锥形，表示炮弹被弹开）
  const tailLen = B * 1.9;
  const tailHalf = B * 0.42;
  const tail: Array<[number, number]> = [
    [B * 0.2, 0],
    [-tailLen * 0.55, -tailHalf],
    [-tailLen, 0],
    [-tailLen * 0.55, tailHalf],
  ];
  fillBurst(
    ctx,
    tail,
    tailLen,
    [
      [0, rgba(P.deflectLight, 0.9)],
      [0.55, rgba(P.deflect, 0.62)],
      [1, rgba(P.deflectDeep, 0.12)],
    ],
    P.seam,
    0.9,
    0.55,
  );

  // 3. 双弧弹开环（弧段避开 +X 入射侧）
  const ringR = model.ringRadius * (0.86 + 0.36 * t);
  ctx.save();
  ctx.lineCap = 'round';
  for (const [a0, a1] of [
    [18 * DEG, 78 * DEG],
    [-78 * DEG, -18 * DEG],
  ] as const) {
    ctx.beginPath();
    ctx.arc(0, 0, ringR, a0, a1);
    ctx.strokeStyle = rgba(P.seam, 0.8);
    ctx.lineWidth = 4.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, ringR, a0, a1);
    ctx.strokeStyle = rgba(P.deflect, 0.95);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, ringR, a0, a1);
    ctx.strokeStyle = rgba(P.deflectLight, 0.9);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  ctx.restore();

  // 4. 冷色锯齿爆闪
  const outer = burstPoints(model.spikeCount, B, B * 0.54, 0.4, 0.22, rng);
  fillBurst(
    ctx,
    outer,
    B,
    [
      [0, P.deflectCore],
      [0.32, P.deflectLight],
      [0.66, P.deflect],
      [1, P.deflectDeep],
    ],
    '#0F172A',
    1.0,
    0.72,
  );
  const inner = burstPoints(5, B * 0.5, B * 0.3, 0.9, 0.2, rng);
  fillBurst(
    ctx,
    inner,
    B * 0.5,
    [
      [0, P.deflectCore],
      [0.6, P.deflectLight],
      [1, P.deflect],
    ],
    P.deflectDeep,
    0.6,
    0.25,
  );

  // 5. 白亮芯
  const coreR = B * 0.3;
  const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.7);
  cg.addColorStop(0, rgba(P.deflectCore, 0.98));
  cg.addColorStop(0.55, rgba(P.deflectLight, 0.7));
  cg.addColorStop(1, rgba(P.deflectLight, 0));
  ctx.fillStyle = cg;
  circlePath(ctx, 0, 0, coreR * 1.7);
  ctx.fill();
  circlePath(ctx, 0, 0, coreR * 0.7);
  ctx.fillStyle = P.deflectCore;
  ctx.fill();

  // 6. 反向弹开火花束（集中朝 -X 半平面）
  for (let i = 0; i < model.sparks; i += 1) {
    const a = Math.PI + (rng() - 0.5) * 2.0;
    const to = B * (1.3 + rng() * 0.55);
    paintSpark(ctx, a, B * 0.46, Math.min(to, 26.5), 1.2, i % 3 === 0 ? P.deflectLight : P.deflect, P.deflectCore, 0.94);
  }

  // 7. 少量灰白碎屑（偏侧后方）
  const tones = [P.ceramic, P.ceramicShade, P.highlight];
  for (let i = 0; i < model.shards; i += 1) {
    const a = Math.PI + (rng() - 0.5) * 2.5;
    const dist = Math.min(22, B * (1.2 + rng() * 0.5));
    paintChip(ctx, Math.cos(a) * dist, Math.sin(a) * dist, 1.35 + rng() * 0.75, rng() * TAU, tones[i % tones.length], 0.9);
  }
}

function paintWallLocal(ctx: CanvasRenderingContext2D, model: HitImpactModel, t: number): void {
  const rng = mulberry32(0x3a11f00d);
  const grow = 0.94 + 0.18 * t;
  const B = model.burstRadius * grow;

  // 1. 尘土外晕（多层柔和尘团）
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * TAU + 0.5 + (rng() - 0.5) * 0.5;
    const d = B * (0.34 + rng() * 0.24);
    const px = Math.cos(a) * d;
    const py = Math.sin(a) * d;
    const rad = B * (1.05 + rng() * 0.3);
    const g = ctx.createRadialGradient(px, py, rad * 0.08, px, py, rad);
    g.addColorStop(0, rgba(P.dustLight, 0.42));
    g.addColorStop(0.5, rgba(P.dust, 0.3));
    g.addColorStop(1, rgba(P.dustDeep, 0));
    ctx.fillStyle = g;
    circlePath(ctx, px, py, rad);
    ctx.fill();
  }

  // 2. 分段尘环（四段弧，不抢破甲环语义）
  paintSegmentedRing(ctx, model.ringRadius * (0.86 + 0.36 * t), 1.9, 0.72, P.dust, P.dustLight, 0);

  // 3. 灰白锯齿尘爆
  const outer = burstPoints(model.spikeCount, B, B * 0.6, 0.15, 0.26, rng);
  fillBurst(
    ctx,
    outer,
    B,
    [
      [0, P.dustLight],
      [0.44, P.dust],
      [1, P.dustDeep],
    ],
    '#1E293B',
    1.0,
    0.62,
  );
  const inner = burstPoints(5, B * 0.5, B * 0.3, 0.75, 0.22, rng);
  fillBurst(
    ctx,
    inner,
    B * 0.5,
    [
      [0, '#FFFFFF'],
      [0.6, P.dustLight],
      [1, P.dust],
    ],
    P.dustDeep,
    0.6,
    0.22,
  );

  // 4. 尘芯
  const coreR = B * 0.26;
  const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.7);
  cg.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  cg.addColorStop(0.55, rgba(P.dustLight, 0.65));
  cg.addColorStop(1, rgba(P.dustLight, 0));
  ctx.fillStyle = cg;
  circlePath(ctx, 0, 0, coreR * 1.7);
  ctx.fill();

  // 5. 墙体碎屑
  const tones = [P.ceramicShade, P.dust, P.mechanicalLight, P.ceramic];
  for (let i = 0; i < model.shards; i += 1) {
    const a = (i / model.shards) * TAU + (rng() - 0.5) * 0.8 + 0.4;
    const dist = Math.min(24, B * (1.1 + rng() * 0.4));
    paintChip(ctx, Math.cos(a) * dist, Math.sin(a) * dist, 1.5 + rng() * 0.9, a + rng() * TAU, tones[i % tones.length], 0.94);
  }

  // 6. 少量火星
  for (let i = 0; i < model.sparks; i += 1) {
    const a = (i / model.sparks) * TAU + (rng() - 0.5) * 0.6;
    const to = B * (1.25 + rng() * 0.4);
    paintSpark(ctx, a, B * 0.4, Math.min(to, 26), 1.05, P.fireMid, P.flash, 0.9);
  }
}

function paintImpactLocal(ctx: CanvasRenderingContext2D, kind: HitArtKind, t: number): void {
  const model = HIT_ART_IMPACTS[kind];
  const grow = 0.94 + 0.18 * t;
  ctx.save();
  ctx.scale(grow, grow);
  if (kind === 'penetrate') paintPenetrateLocal(ctx, model, t);
  else if (kind === 'deflect') paintDeflectLocal(ctx, model, t);
  else paintWallLocal(ctx, model, t);
  ctx.restore();
}

/* ───────────────────────── 准星命中标记 ───────────────────────── */

function paintMarkerLocal(ctx: CanvasRenderingContext2D, model: HitMarkerModel, t: number): void {
  const pop = 0.82 + 0.26 * Math.min(1, t / 0.18) + 0.06 * t;
  ctx.save();
  ctx.scale(pop, pop);
  ctx.lineCap = 'round';

  // 外圈（击毁：四段弧；击穿：细环；未击穿：无外环）
  if (model.kind === 'kill') {
    const arcR = 27;
    const span = 44 * DEG;
    for (let k = 0; k < 4; k += 1) {
      const center = (k * 90 + 0) * DEG;
      const a0 = center - span / 2;
      const a1 = center + span / 2;
      ctx.beginPath();
      ctx.arc(0, 0, arcR, a0, a1);
      ctx.strokeStyle = rgba(P.seam, 0.85);
      ctx.lineWidth = 4.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, arcR, a0, a1);
      ctx.strokeStyle = model.color;
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, arcR, a0, a1);
      ctx.strokeStyle = model.light;
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  } else if (model.kind === 'penetrate') {
    circlePath(ctx, 0, 0, model.armOuter + 4.2);
    ctx.strokeStyle = rgba(P.seam, 0.7);
    ctx.lineWidth = 2.6;
    ctx.stroke();
    circlePath(ctx, 0, 0, model.armOuter + 4.2);
    ctx.strokeStyle = rgba(model.color, 0.62);
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // 四斜刻线（45° / 135° / 225° / 315°）
  for (let k = 0; k < 4; k += 1) {
    const a = (45 + k * 90) * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const x0 = ca * model.armInner;
    const y0 = sa * model.armInner;
    const x1 = ca * model.armOuter;
    const y1 = sa * model.armOuter;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = rgba(P.seam, 0.88);
    ctx.lineWidth = model.armWidth + 1.9;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = model.color;
    ctx.lineWidth = model.armWidth;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = rgba(model.light, 0.9);
    ctx.lineWidth = Math.max(0.55, model.armWidth * 0.34);
    ctx.stroke();
  }

  // 中心：击穿 / 击毁 = 实心点；未击穿 = 空心环
  if (model.kind === 'deflect') {
    circlePath(ctx, 0, 0, 3.4);
    ctx.fillStyle = P.seam;
    ctx.fill();
    circlePath(ctx, 0, 0, 2.3);
    ctx.fillStyle = P.structure;
    ctx.fill();
    circlePath(ctx, 0, 0, 2.3);
    ctx.strokeStyle = model.color;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  } else {
    const dotR = model.kind === 'kill' ? 3.4 : 2.7;
    circlePath(ctx, 0, 0, dotR + 1.1);
    ctx.fillStyle = P.seam;
    ctx.fill();
    circlePath(ctx, 0, 0, dotR);
    ctx.fillStyle = model.color;
    ctx.fill();
    circlePath(ctx, 0, 0, dotR * 0.46);
    ctx.fillStyle = model.light;
    ctx.fill();
  }
  ctx.restore();
}

/* ───────────────────────── 受击方向指示 ───────────────────────── */

function paintDirectionLocal(ctx: CanvasRenderingContext2D, t: number): void {
  const grow = 0.88 + 0.12 * Math.min(1, t / 0.12);
  const dir = HIT_ART_DIRECTION;
  ctx.save();
  ctx.scale(grow, grow);
  ctx.lineCap = 'round';

  // 弧段外晕
  const half = (dir.spanDeg / 2) * DEG;
  ctx.beginPath();
  ctx.arc(0, 0, dir.radius, -half, half);
  ctx.strokeStyle = rgba(dir.color, 0.22);
  ctx.lineWidth = dir.thickness * 2.8;
  ctx.stroke();

  // 弧段：深缝底描边 → 主色 → 内圈高光
  ctx.beginPath();
  ctx.arc(0, 0, dir.radius, -half, half);
  ctx.strokeStyle = rgba(P.seam, 0.88);
  ctx.lineWidth = dir.thickness + 1.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, dir.radius, -half, half);
  ctx.strokeStyle = dir.color;
  ctx.lineWidth = dir.thickness;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, dir.radius, -half, half);
  ctx.strokeStyle = rgba(dir.light, 0.92);
  ctx.lineWidth = Math.max(0.6, dir.thickness * 0.32);
  ctx.stroke();

  // 弧段两端小刻度
  for (const s of [-1, 1] as const) {
    const a = s * half;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(ca * (dir.radius - dir.thickness * 1.1), sa * (dir.radius - dir.thickness * 1.1));
    ctx.lineTo(ca * (dir.radius + dir.thickness * 1.1), sa * (dir.radius + dir.thickness * 1.1));
    ctx.strokeStyle = rgba(P.seam, 0.85);
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ca * (dir.radius - dir.thickness * 1.1), sa * (dir.radius - dir.thickness * 1.1));
    ctx.lineTo(ca * (dir.radius + dir.thickness * 1.1), sa * (dir.radius + dir.thickness * 1.1));
    ctx.strokeStyle = dir.light;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 外指箭头（+X）
  const bx = dir.arrowBaseRadius;
  const tx = dir.arrowTipRadius;
  const hw = dir.arrowHalfWidth;
  ctx.beginPath();
  ctx.moveTo(bx, -hw);
  ctx.lineTo(tx, 0);
  ctx.lineTo(bx, hw);
  ctx.closePath();
  ctx.fillStyle = dir.color;
  ctx.fill();
  ctx.strokeStyle = rgba(P.seam, 0.9);
  ctx.lineWidth = 2.0;
  ctx.lineJoin = 'miter';
  ctx.stroke();
  // 箭头内侧高光
  ctx.beginPath();
  ctx.moveTo(bx + 2.2, -hw * 0.46);
  ctx.lineTo(tx - 3.2, 0);
  ctx.lineTo(bx + 2.2, hw * 0.46);
  ctx.closePath();
  ctx.fillStyle = rgba(dir.light, 0.85);
  ctx.fill();

  ctx.restore();
}

/* ───────────────────────── 对外绘制 API ───────────────────────── */

export interface HitPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 64 母版像素，4 = 256 像素 */
  scale?: number;
  /** 旋转弧度（爆点 = 炮弹入射方向；方向指示 = 指向攻击来源方向） */
  rotation?: number;
  /** 动画进度 0–1（弹出 / 扩散 / 淡出）；缺省 0 = 峰值帧 */
  progress?: number;
  /** 整体不透明度倍率 0–1（默认 1） */
  alpha?: number;
}

function resolveCenter(options: HitPaintOptions, scale: number): { cx: number; cy: number } {
  return {
    cx: options.centerX ?? HIT_ART_ANCHOR[0] * scale,
    cy: options.centerY ?? HIT_ART_ANCHOR[1] * scale,
  };
}

/** 受击爆点：penetrate 击穿 / deflect 未击穿跳弹 / wall 墙体命中 */
export function paintHitImpact(
  ctx: CanvasRenderingContext2D,
  kind: HitArtKind,
  options: HitPaintOptions = {},
): void {
  const t = clamp01(options.progress ?? 0);
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveCenter(options, scale);
  const fade = 1 - Math.pow(t, 2.2);
  const alpha = clamp01(options.alpha ?? 1) * fade;
  if (alpha <= 0.002) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  paintImpactLocal(ctx, kind, t);
  ctx.restore();
}

/** 准星命中标记：penetrate 击穿 / deflect 未击穿 / kill 击毁 */
export function paintHitMarker(
  ctx: CanvasRenderingContext2D,
  kind: HitMarkerKind,
  options: HitPaintOptions = {},
): void {
  const model = HIT_ART_MARKERS[kind];
  const t = clamp01(options.progress ?? 0);
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveCenter(options, scale);
  const fade = t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45;
  const alpha = clamp01(options.alpha ?? 1) * fade;
  if (alpha <= 0.002) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  paintMarkerLocal(ctx, model, t);
  ctx.restore();
}

/** 受击方向指示：+X 指向攻击来源方向 */
export function paintHitDirection(ctx: CanvasRenderingContext2D, options: HitPaintOptions = {}): void {
  const t = clamp01(options.progress ?? 0);
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveCenter(options, scale);
  const fade = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4;
  const alpha = clamp01(options.alpha ?? 1) * fade;
  if (alpha <= 0.002) return;
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  paintDirectionLocal(ctx, t);
  ctx.restore();
}

export interface TankHitFlashOptions {
  /** 坦克中心（目标像素坐标） */
  centerX: number;
  centerY: number;
  /** 闪白半径（px，约车体半长 × 1.2） */
  radiusPx: number;
  /** 受击方：player 我方受击（玫红）/ enemy 敌方受击（暖白） */
  side: 'player' | 'enemy';
  /** 进度 0–1（0 = 刚受击，1 = 结束） */
  progress?: number;
  alpha?: number;
}

/** 坦克受击闪白叠加（加色径向闪，画在坦克之上） */
export function paintTankHitFlash(ctx: CanvasRenderingContext2D, options: TankHitFlashOptions): void {
  const t = clamp01(options.progress ?? 0);
  const a = clamp01(options.alpha ?? 1) * (1 - t) * (1 - t);
  if (a <= 0.002 || options.radiusPx <= 0) return;
  const isPlayer = options.side === 'player';
  const core = isPlayer ? P.direction : P.flash;
  const rim = isPlayer ? P.damageVignette : P.fireMid;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(
    options.centerX,
    options.centerY,
    options.radiusPx * 0.08,
    options.centerX,
    options.centerY,
    options.radiusPx,
  );
  g.addColorStop(0, rgba('#FFFFFF', 0.5 * a));
  g.addColorStop(0.42, rgba(core, 0.36 * a));
  g.addColorStop(1, rgba(rim, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(options.centerX, options.centerY, options.radiusPx, 0, TAU);
  ctx.fill();
  ctx.restore();
}

export interface DamageVignetteOptions {
  /** 屏幕（画布 CSS 像素）宽高 */
  width: number;
  height: number;
  /** 强度 0–1（由受击红晕计时器换算） */
  alpha: number;
}

/** 屏幕受击红晕：四边玫红渐入（玩家坦克被命中时叠加） */
export function paintDamageVignette(ctx: CanvasRenderingContext2D, options: DamageVignetteOptions): void {
  const a = clamp01(options.alpha);
  if (a <= 0.002 || options.width <= 0 || options.height <= 0) return;
  const cx = options.width / 2;
  const cy = options.height / 2;
  const r = Math.hypot(cx, cy);
  const g = ctx.createRadialGradient(cx, cy, r * 0.52, cx, cy, r);
  g.addColorStop(0, rgba(P.damageVignette, 0));
  g.addColorStop(0.72, rgba(P.damageVignette, 0.16 * a));
  g.addColorStop(1, rgba(P.damageVignette, 0.52 * a));
  ctx.save();
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, options.width, options.height);
  ctx.restore();
}

/* ───────────────────────── 画布渲染（浏览器） ───────────────────────── */

export type HitRenderOptions = HitPaintOptions & {
  /** 输出正方形画布边长（像素），默认 256 */
  pixelSize?: number;
};

function renderHitBase(
  pixelSize: number,
  paint: (ctx: CanvasRenderingContext2D, unit: number) => void,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paint(ctx, pixelSize / HIT_ART_MASTER_SIZE);
  return canvas;
}

/** 渲染一张透明底受击爆点贴图 */
export function renderHitImpactCanvas(kind: HitArtKind, options: HitRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = HIT_ART_TEXTURE_SIZE, ...paintOptions } = options;
  return renderHitBase(pixelSize, (ctx, unit) => {
    paintHitImpact(ctx, kind, {
      ...paintOptions,
      centerX: HIT_ART_ANCHOR[0] * unit,
      centerY: HIT_ART_ANCHOR[1] * unit,
      scale: unit,
    });
  });
}

/** 渲染一张透明底准星命中标记贴图 */
export function renderHitMarkerCanvas(kind: HitMarkerKind, options: HitRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = HIT_ART_TEXTURE_SIZE, ...paintOptions } = options;
  return renderHitBase(pixelSize, (ctx, unit) => {
    paintHitMarker(ctx, kind, {
      ...paintOptions,
      centerX: HIT_ART_ANCHOR[0] * unit,
      centerY: HIT_ART_ANCHOR[1] * unit,
      scale: unit,
    });
  });
}

/** 渲染一张透明底受击方向指示贴图（+X 指向攻击来源） */
export function renderHitDirectionCanvas(options: HitRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = HIT_ART_TEXTURE_SIZE, ...paintOptions } = options;
  return renderHitBase(pixelSize, (ctx, unit) => {
    paintHitDirection(ctx, {
      ...paintOptions,
      centerX: HIT_ART_ANCHOR[0] * unit,
      centerY: HIT_ART_ANCHOR[1] * unit,
      scale: unit,
    });
  });
}

/** 按贴图键名渲染（烘焙脚本 / 预览页统一入口） */
export function renderHitSpriteCanvas(key: HitArtSpriteKey, options: HitRenderOptions = {}): HTMLCanvasElement {
  if (key === 'impact-penetrate') return renderHitImpactCanvas('penetrate', options);
  if (key === 'impact-deflect') return renderHitImpactCanvas('deflect', options);
  if (key === 'impact-wall') return renderHitImpactCanvas('wall', options);
  if (key === 'marker-penetrate') return renderHitMarkerCanvas('penetrate', options);
  if (key === 'marker-deflect') return renderHitMarkerCanvas('deflect', options);
  if (key === 'marker-kill') return renderHitMarkerCanvas('kill', options);
  return renderHitDirectionCanvas(options);
}
