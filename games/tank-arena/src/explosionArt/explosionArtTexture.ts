/**
 * 坦克核心殉爆程序化贴图层（Canvas 2D，128 × 128 母版，默认 256 × 256 @2× 输出）
 *
 * 与 explosionArtModel 的序列帧数据一一对应，沿用底盘 / 武器 / 基地同一套「精密沙盘」视觉语言：
 * - 冲击波环：四段式阵营识别色弧环（我方天蓝 / 敌方玫红）+ 0°/90°/180°/270° 十字刻度，
 *   深缝底描边 + 内圈高光，呼应基地反应堆四段光环与瞄准标尺；
 * - 火球：三层锯齿火舌（外焰深橙 → 中焰橙 → 内焰亮黄 → 白热核心），低热量帧叠加暗斑表现碎裂；
 * - 残片：陶瓷装甲 / 机械蓝灰切角小块（深缝描边 + 内侧高光），与坦克材质同源；
 * - 烟尘 / 余烬 / 焦痕 / 辉光：柔和径向渐变（精密沙盘里唯一允许渐变的元素）。
 *
 * 提供以下绘制 API：
 * - paintExplosionFrame：按帧序号（0–7）绘制一帧爆炸序列（锚点 = 爆心，+X 为 0° 刻度方向）；
 * - paintExplosion：按进度 progress（0–1）自动选帧绘制（运行时接入用）；
 * - paintExplosionScorch：绘制地面焦痕贴花（爆炸熄灭后残留）；
 * - renderExplosionCanvas：浏览器环境渲染透明底 RGBA 画布（供烘焙与预览使用）。
 *
 * 只引用本目录 ./explosionArtModel，不触碰整合版 / 渲染 / 音频。
 */

import {
  EXPLOSION_ART_ANCHOR,
  EXPLOSION_ART_FACTIONS,
  EXPLOSION_ART_FRAMES,
  EXPLOSION_ART_MASTER_SIZE,
  EXPLOSION_ART_MAX_RADIUS,
  EXPLOSION_ART_PALETTE,
  EXPLOSION_ART_SCORCH,
  EXPLOSION_ART_TEXTURE_SCALE,
  EXPLOSION_ART_TEXTURE_SIZE,
  explosionFrameAt,
  explosionFrameModel,
  type ExplosionFrameModel,
  type ExplosionSide,
  type ExplosionVec2,
} from './explosionArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const PAL = EXPLOSION_ART_PALETTE;

export const EXPLOSION_ART_TEXTURE_META = {
  masterSize: EXPLOSION_ART_MASTER_SIZE,
  anchor: { x: EXPLOSION_ART_ANCHOR[0], y: EXPLOSION_ART_ANCHOR[1] },
  pixels: EXPLOSION_ART_TEXTURE_SIZE,
  scale: EXPLOSION_ART_TEXTURE_SCALE,
  maxRadiusPx: EXPLOSION_ART_MAX_RADIUS,
  maxRadiusTexturePx: EXPLOSION_ART_MAX_RADIUS * EXPLOSION_ART_TEXTURE_SCALE,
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

function mixHex(from: string, to: string, t: number): string {
  const [r1, g1, b1] = parseHex(from);
  const [r2, g2, b2] = parseHex(to);
  const k = clamp01(t);
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * k);
  const value = (mix(r1, r2) << 16) | (mix(g1, g2) << 8) | mix(b1, b2);
  return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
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

/** 每帧独立的确定性随机源（同帧同种子 → 烘焙与运行时完全一致） */
function frameRng(frameIndex: number, salt: number): () => number {
  const seed = (0x1f123bb5 ^ Math.imul(frameIndex + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  return mulberry32(seed);
}

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

function polygonPath(ctx: CanvasRenderingContext2D, pts: readonly ExplosionVec2[]): void {
  ctx.beginPath();
  if (pts.length === 0) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径（残片 / 小件） */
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

/** 锯齿火舌轮廓：spikes 个外尖角 + 内凹角交替，半径带确定性抖动 */
function burstPoints(
  spikes: number,
  outer: number,
  inner: number,
  phase: number,
  jitter: number,
  rng: () => number,
): ExplosionVec2[] {
  const pts: ExplosionVec2[] = [];
  const n = spikes * 2;
  for (let i = 0; i < n; i += 1) {
    const a = phase + (i / n) * TAU;
    const base = i % 2 === 0 ? outer : inner;
    const r = Math.max(0.2, base * (1 + (rng() - 0.5) * jitter));
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/* ───────────────────────── 固定随机池（跨帧连续） ───────────────────────── */

interface DebrisSeed {
  angle: number;
  dist: number;
  size: number;
  tone: number;
  spin: number;
}

interface EmberSeed {
  angle: number;
  dist: number;
  size: number;
  streak: number;
}

interface SmokeSeed {
  angle: number;
  dist: number;
  rad: number;
  tone: number;
}

let debrisCache: DebrisSeed[] | null = null;
let emberCache: EmberSeed[] | null = null;
let smokeCache: SmokeSeed[] | null = null;

const DEBRIS_POOL = 16;
const EMBER_POOL = 22;
const SMOKE_POOL = 8;

/** 残片池：角度均匀铺开 + 小抖动，距离 / 大小 / 自旋固定 → 逐帧沿同一方向向外飞散 */
function debrisPool(): DebrisSeed[] {
  if (debrisCache) return debrisCache;
  const rng = mulberry32(0x51ed270b);
  const out: DebrisSeed[] = [];
  for (let i = 0; i < DEBRIS_POOL; i += 1) {
    out.push({
      angle: (i / DEBRIS_POOL) * TAU + (rng() - 0.5) * 0.46,
      dist: 0.86 + rng() * 0.14,
      size: 1.9 + rng() * 1.9,
      tone: i % 4,
      spin: (rng() - 0.5) * 2.6,
    });
  }
  debrisCache = out;
  return out;
}

/** 余烬池：角度 / 距离 / 大小固定，距离随冲击波半径外扩 */
function emberPool(): EmberSeed[] {
  if (emberCache) return emberCache;
  const rng = mulberry32(0x2f6e2b1d);
  const out: EmberSeed[] = [];
  for (let i = 0; i < EMBER_POOL; i += 1) {
    out.push({
      angle: (i / EMBER_POOL) * TAU + (rng() - 0.5) * 0.6,
      dist: 0.3 + rng() * 0.62,
      size: 0.85 + rng() * 0.8,
      streak: 1.6 + rng() * 2.2,
    });
  }
  emberCache = out;
  return out;
}

/** 烟团池：8 个固定方位 / 体量，逐帧随 smokeRadius 扩散并缓慢旋转 */
function smokePool(): SmokeSeed[] {
  if (smokeCache) return smokeCache;
  const rng = mulberry32(0x77a1c0de);
  const out: SmokeSeed[] = [];
  for (let i = 0; i < SMOKE_POOL; i += 1) {
    out.push({
      angle: (i / SMOKE_POOL) * TAU + (rng() - 0.5) * 0.5,
      dist: 0.18 + rng() * 0.24,
      rad: 0.28 + rng() * 0.14,
      tone: i % 2,
    });
  }
  smokeCache = out;
  return out;
}

/* ───────────────────────── 各图层绘制 ───────────────────────── */

/** 地面焦痕（帧内底层）：中心深色烧灼斑 + 放射状烟熏条纹 */
function paintGroundScorch(ctx: CanvasRenderingContext2D, alpha: number, frameIndex: number): void {
  if (alpha <= 0.001) return;
  const R = EXPLOSION_ART_MAX_RADIUS;
  const grow = 0.78 + 0.12 * Math.min(1, frameIndex / 6);
  const rad = R * grow;
  const g = ctx.createRadialGradient(0, 0, rad * 0.06, 0, 0, rad);
  g.addColorStop(0, rgba(PAL.scorch, 0.82 * alpha));
  g.addColorStop(0.46, rgba(PAL.scorch, 0.5 * alpha));
  g.addColorStop(0.78, rgba(PAL.scorch, 0.18 * alpha));
  g.addColorStop(1, rgba(PAL.scorch, 0));
  ctx.fillStyle = g;
  circlePath(ctx, 0, 0, rad);
  ctx.fill();

  // 放射状烟熏条纹（固定 9 条楔形，逐帧随焦痕加深）
  const rng = mulberry32(0x3b7d1a55);
  const rays = 9;
  for (let i = 0; i < rays; i += 1) {
    const a = (i / rays) * TAU + (rng() - 0.5) * 0.3;
    const len = R * (0.62 + rng() * 0.24);
    const half = 0.07 + rng() * 0.06;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a - half * 0.4) * rad * 0.16, Math.sin(a - half * 0.4) * rad * 0.16);
    ctx.lineTo(Math.cos(a - half) * len, Math.sin(a - half) * len);
    ctx.lineTo(Math.cos(a + half) * len, Math.sin(a + half) * len);
    ctx.lineTo(Math.cos(a + half * 0.4) * rad * 0.16, Math.sin(a + half * 0.4) * rad * 0.16);
    ctx.closePath();
    ctx.fillStyle = rgba(PAL.scorch, 0.24 * alpha);
    ctx.fill();
  }
}

/** 四段式阵营色冲击波环 + 十字刻度（0°/90°/180°/270° 为刻度与弧段间隙） */
function paintShockRing(
  ctx: CanvasRenderingContext2D,
  radius: number,
  width: number,
  alpha: number,
  side: ExplosionSide,
): void {
  if (radius <= 0.5 || alpha <= 0.001) return;
  const fac = EXPLOSION_ART_FACTIONS[side];
  const r = Math.min(radius, EXPLOSION_ART_MAX_RADIUS);

  ctx.save();
  ctx.lineCap = 'round';

  // 外圈柔光
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.strokeStyle = rgba(fac.accent, 0.18 * alpha);
  ctx.lineWidth = width * 2.4;
  ctx.stroke();

  // 四段式主环：弧段以 45° / 135° / 225° / 315° 为中心，间隙落在十字刻度方向
  const arcs = 4;
  const span = (90 - 14) * DEG;
  for (let k = 0; k < arcs; k += 1) {
    const center = (k * 90 + 45) * DEG;
    const a0 = center - span / 2;
    const a1 = center + span / 2;
    // 深缝底描边
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a1);
    ctx.strokeStyle = rgba(PAL.seam, 0.82 * alpha);
    ctx.lineWidth = width + 1.8;
    ctx.stroke();
    // 阵营色主环
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a1);
    ctx.strokeStyle = rgba(fac.accent, alpha);
    ctx.lineWidth = width;
    ctx.stroke();
    // 内圈高光
    ctx.beginPath();
    ctx.arc(0, 0, r, a0, a1);
    ctx.strokeStyle = rgba(fac.accentLight, 0.9 * alpha);
    ctx.lineWidth = Math.max(0.55, width * 0.32);
    ctx.stroke();
  }

  // 十字刻度（穿过弧段间隙，精密标尺感）
  const tickIn = r - width * 1.9;
  const tickOut = Math.min(EXPLOSION_ART_MAX_RADIUS - 1.6, r + width * 1.9);
  for (let k = 0; k < 4; k += 1) {
    const a = k * 90 * DEG;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(ca * tickIn, sa * tickIn);
    ctx.lineTo(ca * tickOut, sa * tickOut);
    ctx.strokeStyle = rgba(PAL.seam, 0.82 * alpha);
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ca * tickIn, sa * tickIn);
    ctx.lineTo(ca * tickOut, sa * tickOut);
    ctx.strokeStyle = rgba(fac.accentLight, 0.95 * alpha);
    ctx.lineWidth = 1.0;
    ctx.stroke();
  }
  ctx.restore();
}

/** 单层锯齿火舌：径向渐变实色填充（中心亮 → 外缘暗）+ 深色描边 */
function fillBurstLayer(
  ctx: CanvasRenderingContext2D,
  pts: readonly ExplosionVec2[],
  radius: number,
  centerColor: string,
  edgeColor: string,
  seamAlpha: number,
): void {
  ctx.save();
  polygonPath(ctx, pts);
  const g = ctx.createRadialGradient(0, 0, radius * 0.06, 0, 0, radius * 1.02);
  g.addColorStop(0, centerColor);
  g.addColorStop(0.68, centerColor);
  g.addColorStop(1, edgeColor);
  ctx.fillStyle = g;
  ctx.fill();
  if (seamAlpha > 0.01) {
    polygonPath(ctx, pts);
    ctx.strokeStyle = rgba('#3A1108', seamAlpha);
    ctx.lineWidth = 1.05;
    ctx.lineJoin = 'miter';
    ctx.stroke();
  }
  ctx.restore();
}

/** 火球：外焰 / 中焰 / 内焰三层锯齿 + 低热量暗斑 + 白热核心 */
function paintFireball(
  ctx: CanvasRenderingContext2D,
  radius: number,
  heat: number,
  coreRadius: number,
  frameIndex: number,
): void {
  if (radius <= 0.6) return;
  const rng = frameRng(frameIndex, 11);
  const phase = frameIndex * 0.41;
  const h = clamp01(heat);

  // 火球外晕
  const halo = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius * 1.24);
  halo.addColorStop(0, rgba(PAL.fire, 0.3 * h));
  halo.addColorStop(0.6, rgba(PAL.fireDeep, 0.14 * h));
  halo.addColorStop(1, rgba(PAL.fireDeep, 0));
  ctx.fillStyle = halo;
  circlePath(ctx, 0, 0, radius * 1.24);
  ctx.fill();

  // 外焰层
  const outerPts = burstPoints(12, radius, radius * 0.74, phase, 0.18, rng);
  fillBurstLayer(
    ctx,
    outerPts,
    radius,
    mixHex(PAL.fireDark, PAL.fire, 0.35 + 0.65 * h),
    mixHex('#4A1508', PAL.fireDeep, 0.3 + 0.7 * h),
    0.78,
  );

  // 中焰层
  const midR = radius * 0.76;
  const midPts = burstPoints(11, midR, midR * 0.72, -phase * 1.35 + 0.34, 0.2, rng);
  fillBurstLayer(
    ctx,
    midPts,
    midR,
    mixHex(PAL.fireDeep, PAL.fireMid, 0.25 + 0.75 * h),
    mixHex(PAL.fireDeep, PAL.fire, 0.35 + 0.65 * h),
    0.34,
  );

  // 内焰层
  const innerR = radius * 0.5;
  const innerPts = burstPoints(9, innerR, innerR * 0.7, phase * 1.6 + 0.82, 0.22, rng);
  fillBurstLayer(
    ctx,
    innerPts,
    innerR,
    mixHex(PAL.fire, PAL.fireLight, 0.2 + 0.8 * h),
    mixHex(PAL.fireMid, PAL.flash, 0.25 + 0.75 * h),
    0,
  );

  // 低热量暗斑：火球碎裂时从内部翻出黑烟
  if (h < 0.74) {
    const holes = Math.max(1, Math.round((0.74 - h) * 14));
    ctx.save();
    polygonPath(ctx, outerPts);
    ctx.clip();
    for (let i = 0; i < holes; i += 1) {
      const a = rng() * TAU;
      const d = rng() * radius * 0.64;
      const hr = radius * (0.11 + rng() * 0.16);
      const hx = Math.cos(a) * d;
      const hy = Math.sin(a) * d;
      const hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr);
      hg.addColorStop(0, rgba(PAL.smokeDeep, 0.66));
      hg.addColorStop(0.6, rgba(PAL.smoke, 0.4));
      hg.addColorStop(1, rgba(PAL.smokeDeep, 0));
      ctx.fillStyle = hg;
      circlePath(ctx, hx, hy, hr);
      ctx.fill();
    }
    ctx.restore();
  }

  // 白热核心
  if (coreRadius > 0.4) {
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, coreRadius * 2.3);
    cg.addColorStop(0, rgba(PAL.coreHot, 0.6 + 0.4 * h));
    cg.addColorStop(0.4, rgba(PAL.flash, 0.86 * h));
    cg.addColorStop(0.74, rgba(PAL.fireLight, 0.44 * h));
    cg.addColorStop(1, rgba(PAL.fireLight, 0));
    ctx.fillStyle = cg;
    circlePath(ctx, 0, 0, coreRadius * 2.3);
    ctx.fill();
    circlePath(ctx, 0, 0, coreRadius * 0.74);
    ctx.fillStyle = rgba(PAL.coreHot, 0.96);
    ctx.fill();
  }
}

/** 起爆十字星芒（四长芒 + 四短斜芒 + 中心柔光） */
function paintFlashFlare(ctx: CanvasRenderingContext2D, length: number): void {
  if (length <= 0.6) return;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, length * 1.12);
  g.addColorStop(0, rgba(PAL.coreHot, 0.88));
  g.addColorStop(0.34, rgba(PAL.flash, 0.52));
  g.addColorStop(1, rgba(PAL.flash, 0));
  ctx.fillStyle = g;
  circlePath(ctx, 0, 0, length * 1.12);
  ctx.fill();

  const spikes: Array<[number, number, number]> = [
    [0, length, 3.6],
    [90 * DEG, length, 3.6],
    [180 * DEG, length, 3.6],
    [270 * DEG, length, 3.6],
    [45 * DEG, length * 0.56, 2.5],
    [135 * DEG, length * 0.56, 2.5],
    [225 * DEG, length * 0.56, 2.5],
    [315 * DEG, length * 0.56, 2.5],
  ];
  for (const [a, len, halfW] of spikes) {
    ctx.save();
    ctx.rotate(a);
    // 外晕层
    ctx.beginPath();
    ctx.moveTo(-len * 0.16, 0);
    ctx.lineTo(0, -halfW * 1.55);
    ctx.lineTo(len * 1.06, 0);
    ctx.lineTo(0, halfW * 1.55);
    ctx.closePath();
    ctx.fillStyle = rgba(PAL.fireLight, 0.5);
    ctx.fill();
    // 白热芯
    ctx.beginPath();
    ctx.moveTo(-len * 0.1, 0);
    ctx.lineTo(0, -halfW);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, halfW);
    ctx.closePath();
    ctx.fillStyle = rgba(PAL.coreHot, 0.96);
    ctx.fill();
    ctx.restore();
  }
}

/** 装甲 / 机械残片：切角小块 + 深缝描边 + 内侧高光，沿固定方向随帧外抛并翻滚 */
function paintDebris(ctx: CanvasRenderingContext2D, frame: ExplosionFrameModel): void {
  if (frame.debris <= 0 || frame.debrisAlpha <= 0.001) return;
  const pool = debrisPool();
  const R = EXPLOSION_ART_MAX_RADIUS;
  const tones = [PAL.ceramic, PAL.ceramicShade, PAL.mechanicalHi, PAL.mechanicalLight];
  const count = Math.min(frame.debris, pool.length);
  ctx.save();
  ctx.globalAlpha = frame.debrisAlpha;
  for (let i = 0; i < count; i += 1) {
    const seed = pool[i];
    const dist = frame.debrisRadius * R * seed.dist;
    const x = Math.cos(seed.angle) * dist;
    const y = Math.sin(seed.angle) * dist;
    const rot = seed.angle + seed.spin * (0.5 + frame.index * 0.36);
    const s = seed.size;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    // 深缝底
    chamferBoxPath(ctx, 0, 0, s + 0.7, s * 0.62 + 0.7, s * 0.42);
    ctx.fillStyle = PAL.seam;
    ctx.fill();
    // 残片本体
    chamferBoxPath(ctx, 0, 0, s, s * 0.62, s * 0.34);
    ctx.fillStyle = tones[seed.tone];
    ctx.fill();
    // 内侧高光
    ctx.strokeStyle = rgba(PAL.highlight, 0.55);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(-s * 0.62, -s * 0.32);
    ctx.lineTo(s * 0.36, -s * 0.32);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** 余烬：外晕 + 亮点 + 径向拖尾（随冲击波半径外扩） */
function paintEmbers(ctx: CanvasRenderingContext2D, frame: ExplosionFrameModel): void {
  if (frame.embers <= 0) return;
  const pool = emberPool();
  const R = EXPLOSION_ART_MAX_RADIUS;
  const count = Math.min(frame.embers, pool.length);
  const spread = Math.max(0.3, frame.shockRadius);
  const fade = Math.max(0.4, 1 - frame.index * 0.08);
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const seed = pool[i];
    const dist = R * spread * seed.dist * 0.92;
    const x = Math.cos(seed.angle) * dist;
    const y = Math.sin(seed.angle) * dist;
    const r = seed.size;
    const alpha = fade;

    // 外晕
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 3.1);
    g.addColorStop(0, rgba(PAL.flash, 0.88 * alpha));
    g.addColorStop(0.34, rgba(PAL.ember, 0.48 * alpha));
    g.addColorStop(1, rgba(PAL.fire, 0));
    ctx.fillStyle = g;
    circlePath(ctx, x, y, r * 3.1);
    ctx.fill();

    // 径向拖尾（越早的帧越长，表现高速外抛）
    if (frame.index <= 4) {
      const len = r * seed.streak * (1.5 - frame.index * 0.2);
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(seed.angle) * len, y - Math.sin(seed.angle) * len);
      ctx.lineTo(x, y);
      ctx.strokeStyle = rgba(PAL.ember, 0.5 * alpha);
      ctx.lineWidth = Math.max(0.55, r * 0.72);
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 亮点
    circlePath(ctx, x, y, r);
    ctx.fillStyle = rgba(PAL.flash, alpha);
    ctx.fill();
  }
  ctx.restore();
}

/** 烟团：柔和径向渐变（精密沙盘允许的烟尘表现），逐帧扩散并缓慢旋转 */
function paintSmoke(ctx: CanvasRenderingContext2D, frame: ExplosionFrameModel): void {
  if (frame.smoke <= 0 || frame.smokeAlpha <= 0.001) return;
  const pool = smokePool();
  const R = EXPLOSION_ART_MAX_RADIUS;
  const spread = frame.smokeRadius * R;
  const count = Math.min(frame.smoke, pool.length);
  const spin = frame.index * 0.14;
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const seed = pool[i];
    const a = seed.angle + spin;
    const dist = spread * seed.dist;
    const x = Math.cos(a) * dist;
    const y = Math.sin(a) * dist;
    const rad = spread * seed.rad;
    const alpha = frame.smokeAlpha * (0.72 + 0.28 * seed.tone);
    const core = seed.tone === 0 ? mixHex(PAL.smoke, '#64748B', 0.45) : PAL.smoke;
    const edge = seed.tone === 0 ? PAL.smokeDeep : PAL.scorch;
    const g = ctx.createRadialGradient(x - rad * 0.16, y - rad * 0.18, rad * 0.08, x, y, rad);
    g.addColorStop(0, rgba(core, 0.72 * alpha));
    g.addColorStop(0.56, rgba(edge, 0.52 * alpha));
    g.addColorStop(1, rgba(edge, 0));
    ctx.fillStyle = g;
    circlePath(ctx, x, y, rad);
    ctx.fill();
  }
  ctx.restore();
}

/** 单帧局部绘制（原点 = 爆心，单位 = 母版 px） */
function paintFrameLocal(
  ctx: CanvasRenderingContext2D,
  frame: ExplosionFrameModel,
  side: ExplosionSide,
): void {
  const R = EXPLOSION_ART_MAX_RADIUS;
  // 1. 地面焦痕（底层）
  paintGroundScorch(ctx, frame.scorchAlpha, frame.index);
  // 2. 四段式冲击波环
  paintShockRing(ctx, frame.shockRadius * R, frame.shockWidth, frame.shockAlpha, side);
  // 3. 火球 + 白热核心
  paintFireball(ctx, frame.fireballRadius * R, frame.fireballHeat, frame.coreRadius * R, frame.index);
  // 4. 起爆十字星芒（仅前几帧）
  paintFlashFlare(ctx, frame.flareLength);
  // 5. 烟团（后段帧覆盖火球，形成浓烟）
  paintSmoke(ctx, frame);
  // 6. 残片（压在烟与火之上，始终可辨）
  paintDebris(ctx, frame);
  // 7. 余烬
  paintEmbers(ctx, frame);
}

/** 焦痕贴花局部绘制（原点 = 爆心，单位 = 母版 px） */
function paintScorchLocal(ctx: CanvasRenderingContext2D, alpha: number): void {
  const a = clamp01(alpha);
  if (a <= 0.001) return;
  const R = EXPLOSION_ART_SCORCH.radius;
  const rng = mulberry32(0x6a09e667);

  // 1. 主焦斑（不规则放射渐变）
  const g = ctx.createRadialGradient(0, 0, R * 0.05, 0, 0, R);
  g.addColorStop(0, rgba(PAL.scorch, 0.82 * a));
  g.addColorStop(0.42, rgba(PAL.scorch, 0.56 * a));
  g.addColorStop(0.76, rgba(PAL.scorch, 0.24 * a));
  g.addColorStop(1, rgba(PAL.scorch, 0));
  ctx.fillStyle = g;
  circlePath(ctx, 0, 0, R);
  ctx.fill();

  // 2. 放射状烟熏条纹（楔形）
  for (let i = 0; i < EXPLOSION_ART_SCORCH.sootRays; i += 1) {
    const ang = (i / EXPLOSION_ART_SCORCH.sootRays) * TAU + (rng() - 0.5) * 0.32;
    const len = R * (0.62 + rng() * 0.34);
    const half = 0.05 + rng() * 0.07;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang - half * 0.3) * R * 0.12, Math.sin(ang - half * 0.3) * R * 0.12);
    ctx.lineTo(Math.cos(ang - half) * len, Math.sin(ang - half) * len);
    ctx.lineTo(Math.cos(ang + half) * len, Math.sin(ang + half) * len);
    ctx.lineTo(Math.cos(ang + half * 0.3) * R * 0.12, Math.sin(ang + half * 0.3) * R * 0.12);
    ctx.closePath();
    ctx.fillStyle = rgba(PAL.scorch, (0.18 + rng() * 0.12) * a);
    ctx.fill();
  }

  // 3. 分叉裂纹（深缝折线 + 微弱高光）
  for (let i = 0; i < EXPLOSION_ART_SCORCH.cracks; i += 1) {
    const baseAng = (i / EXPLOSION_ART_SCORCH.cracks) * TAU + (rng() - 0.5) * 0.5;
    let r = R * 0.1;
    let ang = baseAng;
    const pts: ExplosionVec2[] = [[Math.cos(ang) * r, Math.sin(ang) * r]];
    const segs = 4 + Math.floor(rng() * 3);
    const target = R * (0.5 + rng() * 0.36);
    for (let s = 0; s < segs; s += 1) {
      r += ((target - r) * (0.72 + rng() * 0.4)) / Math.max(1, segs - s);
      ang += (rng() - 0.5) * 0.44;
      pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
    }
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let p = 1; p < pts.length; p += 1) ctx.lineTo(pts[p][0], pts[p][1]);
    ctx.strokeStyle = rgba('#040303', 0.86 * a);
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + 0.7, pts[0][1] + 0.7);
    for (let p = 1; p < pts.length; p += 1) ctx.lineTo(pts[p][0] + 0.7, pts[p][1] + 0.7);
    ctx.strokeStyle = rgba(PAL.ceramicShade, 0.16 * a);
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.restore();
  }

  // 4. 中心余温微光
  const fg = ctx.createRadialGradient(0, 0, 1, 0, 0, R * 0.42);
  fg.addColorStop(0, rgba(PAL.fire, 0.26 * a));
  fg.addColorStop(0.55, rgba(PAL.fireDeep, 0.14 * a));
  fg.addColorStop(1, rgba(PAL.fireDeep, 0));
  ctx.fillStyle = fg;
  circlePath(ctx, 0, 0, R * 0.42);
  ctx.fill();

  // 5. 散落残片（切角小块：陶瓷 / 机械蓝灰）
  const tones = [PAL.ceramic, PAL.ceramicShade, PAL.mechanicalHi, PAL.mechanicalLight];
  for (let i = 0; i < EXPLOSION_ART_SCORCH.debrisBits; i += 1) {
    const ang = (i / EXPLOSION_ART_SCORCH.debrisBits) * TAU + (rng() - 0.5) * 0.8;
    const dist = R * (0.22 + rng() * 0.56);
    const s = 1.8 + rng() * 1.9;
    const x = Math.cos(ang) * dist;
    const y = Math.sin(ang) * dist;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rng() * TAU);
    ctx.globalAlpha = (0.72 + rng() * 0.24) * a;
    chamferBoxPath(ctx, 0, 0, s + 0.6, s * 0.62 + 0.6, s * 0.4);
    ctx.fillStyle = PAL.seam;
    ctx.fill();
    chamferBoxPath(ctx, 0, 0, s, s * 0.62, s * 0.32);
    ctx.fillStyle = tones[i % 4];
    ctx.fill();
    ctx.strokeStyle = rgba(PAL.highlight, 0.4);
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(-s * 0.6, -s * 0.3);
    ctx.lineTo(s * 0.34, -s * 0.3);
    ctx.stroke();
    ctx.restore();
  }

  // 6. 余烬微光
  for (let i = 0; i < EXPLOSION_ART_SCORCH.embers; i += 1) {
    const ang = (i / EXPLOSION_ART_SCORCH.embers) * TAU + (rng() - 0.5) * 1.1;
    const dist = R * (0.1 + rng() * 0.5);
    const x = Math.cos(ang) * dist;
    const y = Math.sin(ang) * dist;
    const er = 0.9 + rng() * 0.9;
    const eg = ctx.createRadialGradient(x, y, 0, x, y, er * 3.2);
    eg.addColorStop(0, rgba(PAL.flash, 0.9 * a));
    eg.addColorStop(0.36, rgba(PAL.ember, 0.5 * a));
    eg.addColorStop(1, rgba(PAL.fire, 0));
    ctx.fillStyle = eg;
    circlePath(ctx, x, y, er * 3.2);
    ctx.fill();
    circlePath(ctx, x, y, er);
    ctx.fillStyle = rgba(PAL.flash, 0.95 * a);
    ctx.fill();
  }
}

/* ───────────────────────── 对外绘制 API ───────────────────────── */

export interface ExplosionPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 128 母版像素，2 = 256 像素 */
  scale?: number;
  /** 阵营（决定冲击波环识别色）：player 天蓝 / enemy 玫红 */
  side?: ExplosionSide;
  /** 帧序号 0–7（优先于 progress） */
  frame?: number;
  /** 动画进度 0–1（未指定 frame 时按时间轴自动选帧） */
  progress?: number;
  /** 整体不透明度倍率 0–1（默认 1） */
  alpha?: number;
  /** 绕爆心的旋转角（弧度；旋转残片 / 余烬 / 烟团分布） */
  rotation?: number;
}

export interface ExplosionScorchPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 128 母版像素，2 = 256 像素 */
  scale?: number;
  /** 绕爆心的旋转角（弧度） */
  rotation?: number;
  /** 不透明度倍率 0–1（默认 1） */
  alpha?: number;
}

export type ExplosionRenderOptions = ExplosionPaintOptions & {
  /** 输出正方形画布边长（像素），默认 256 */
  pixelSize?: number;
  /** 绘制层：frame 爆炸序列帧（默认）/ scorch 焦痕贴花 */
  layer?: 'frame' | 'scorch';
};

function resolveExplosionFrame(options: ExplosionPaintOptions): ExplosionFrameModel {
  if (options.frame !== undefined) return explosionFrameModel(options.frame);
  return explosionFrameModel(explosionFrameAt(options.progress ?? 0));
}

/** 绘制一帧核心殉爆序列（锚点 = 爆心，+X 为 0° 刻度方向） */
export function paintExplosionFrame(
  ctx: CanvasRenderingContext2D,
  frameIndex: number,
  options: ExplosionPaintOptions = {},
): void {
  const frame = explosionFrameModel(frameIndex);
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? EXPLOSION_ART_ANCHOR[0] * scale;
  const cy = options.centerY ?? EXPLOSION_ART_ANCHOR[1] * scale;
  const alpha = clamp01(options.alpha ?? 1);
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  if (alpha < 0.999) ctx.globalAlpha *= alpha;
  paintFrameLocal(ctx, frame, options.side ?? 'player');
  ctx.restore();
}

/** 按进度（0–1）绘制核心殉爆：未指定 frame 时自动选帧 */
export function paintExplosion(ctx: CanvasRenderingContext2D, options: ExplosionPaintOptions = {}): void {
  const frame = resolveExplosionFrame(options);
  paintExplosionFrame(ctx, frame.index, options);
}

/** 绘制地面焦痕贴花（爆炸熄灭后残留） */
export function paintExplosionScorch(
  ctx: CanvasRenderingContext2D,
  options: ExplosionScorchPaintOptions = {},
): void {
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? EXPLOSION_ART_ANCHOR[0] * scale;
  const cy = options.centerY ?? EXPLOSION_ART_ANCHOR[1] * scale;
  const alpha = clamp01(options.alpha ?? 1);
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  paintScorchLocal(ctx, 1);
  ctx.restore();
}

/** 渲染一张透明底爆炸贴图（浏览器环境），返回画布 */
export function renderExplosionCanvas(options: ExplosionRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = EXPLOSION_ART_TEXTURE_SIZE, layer = 'frame', ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  const unit = pixelSize / EXPLOSION_ART_MASTER_SIZE;
  const centerX = EXPLOSION_ART_ANCHOR[0] * unit;
  const centerY = EXPLOSION_ART_ANCHOR[1] * unit;
  if (layer === 'scorch') {
    paintExplosionScorch(ctx, { ...paintOptions, centerX, centerY, scale: unit });
  } else {
    paintExplosion(ctx, { ...paintOptions, centerX, centerY, scale: unit });
  }
  return canvas;
}

/** 帧序号 → 帧 key（烘焙脚本 / 图集命名用） */
export function explosionFrameKey(frameIndex: number): string {
  return explosionFrameModel(frameIndex).key;
}

/** 爆炸序列帧总数（与模型保持一致） */
export const EXPLOSION_ART_TOTAL_FRAMES = EXPLOSION_ART_FRAMES.length;
