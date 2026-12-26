/**
 * 基地程序化贴图层（Canvas 2D，256 × 256 母版，默认 512 × 512 @2× 输出）
 *
 * 与 baseArtModel 的建模数据一一对应，提供可拆分的绘制 API：
 * - paintBasePlatform：平台层（八角警戒基座 + 警戒环 + 锚固块 + 停机坪引导标记）；
 * - paintBaseCore：核心堡垒层（8 片陶瓷装甲瓣 + 八角领环 + 四段反应堆光环 + 能量导管 + 中心插口）；
 * - paintBaseTurret：防御炮塔层（独立回转，复用标准炮美术；支持后坐与开炮反馈 fireState）；
 * - paintBaseDeck：平台 + 核心（静态底座，含受损档位与已毁残骸）；
 * - paintBase：完整基地 = 静态底座 + 回转炮塔（已毁档位自动不画炮塔）；
 * - renderBaseCanvas：浏览器环境渲染透明底 RGBA 画布（支持 layer 拆分，供烘焙与预览使用）。
 *
 * 视觉语言与底盘 / 武器一致的「精密沙盘」：实色填充 + 内侧倒角高光 + 深接缝外框，不做噪点旧化；
 * 只有反应堆辉光、焦痕、烟雾与余烬使用柔和径向透明渐变。
 */

import type { BaseSide } from '../base';
import type { WeaponFireVisualState } from '../weapons/fireFeedback';
import { paintWeaponFire } from '../weapons/weaponFireTexture';
import { paintWeapon, WEAPON_PALETTE } from '../weapons/weaponTexture';
import {
  BASE_ART_ANCHOR,
  BASE_ART_APRON_DISTANCE,
  BASE_ART_CORE_RADIUS,
  BASE_ART_FACTIONS,
  BASE_ART_FOOTPRINT_RADIUS,
  BASE_ART_MASTER_SIZE,
  BASE_ART_MODEL,
  BASE_ART_MUZZLE_OFFSET,
  BASE_ART_PX_PER_CELL,
  BASE_ART_TEXTURE_SCALE,
  BASE_ART_TEXTURE_SIZE,
  baseDamageState,
  baseTurretHousingPoints,
  type BaseDamageLevel,
  type BaseVec2,
} from './baseArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** 固定材质色板（与底盘 / 武器同一套精密沙盘色系） */
export const BASE_ART_PALETTE = {
  structure: WEAPON_PALETTE.structure,
  mechanical: WEAPON_PALETTE.mechanical,
  mechanicalHi: WEAPON_PALETTE.mechanicalHi,
  mechanicalLight: WEAPON_PALETTE.mechanicalLight,
  ceramic: WEAPON_PALETTE.ceramic,
  ceramicShade: WEAPON_PALETTE.ceramicShade,
  highlight: WEAPON_PALETTE.highlight,
  seam: WEAPON_PALETTE.seam,
  coreHot: '#FFFFFF',
  scorch: '#120E0D',
  ember: '#FB923C',
  fire: '#F97316',
  smoke: '#334155',
  debris: '#0E1626',
  void: '#070D19',
} as const;

export const BASE_ART_TEXTURE_META = {
  masterSize: BASE_ART_MASTER_SIZE,
  anchor: { x: BASE_ART_ANCHOR[0], y: BASE_ART_ANCHOR[1] },
  pxPerCell: BASE_ART_PX_PER_CELL,
  pixels: BASE_ART_TEXTURE_SIZE,
  scale: BASE_ART_TEXTURE_SCALE,
  footprintRadiusPx: BASE_ART_FOOTPRINT_RADIUS,
  coreRadiusPx: BASE_ART_CORE_RADIUS,
  apronDistancePx: BASE_ART_APRON_DISTANCE,
  muzzleOffsetPx: BASE_ART_MUZZLE_OFFSET,
} as const;

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function clampLevel(level: number | undefined): BaseDamageLevel {
  const n = Number.isFinite(level) ? Math.round(level as number) : 0;
  return Math.min(4, Math.max(0, n)) as BaseDamageLevel;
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
  const k = Math.min(1, Math.max(0, t));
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

/* ───────────────────────── 路径工具 ───────────────────────── */

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}

function arcPoints(
  cx: number,
  cy: number,
  radius: number,
  a0: number,
  a1: number,
  steps: number,
): BaseVec2[] {
  const out: BaseVec2[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = a0 + ((a1 - a0) * i) / steps;
    out.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
  }
  return out;
}

/** 圆角多边形路径（radius = 0 时退化为尖角折线） */
function pathFromPoints(
  ctx: CanvasRenderingContext2D,
  points: readonly BaseVec2[],
  radius = 0,
): void {
  const n = points.length;
  ctx.beginPath();
  if (n < 3) return;
  if (radius <= 0.01) {
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < n; i += 1) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
    return;
  }
  const first = points[0];
  const last = points[n - 1];
  ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  for (let i = 0; i < n; i += 1) {
    const prev = points[(i - 1 + n) % n];
    const corner = points[i];
    const next = points[(i + 1) % n];
    const d1 = Math.hypot(corner[0] - prev[0], corner[1] - prev[1]);
    const d2 = Math.hypot(next[0] - corner[0], next[1] - corner[1]);
    const r = Math.max(0, Math.min(radius, d1 * 0.45, d2 * 0.45));
    ctx.arcTo(corner[0], corner[1], next[0], next[1], r);
  }
  ctx.closePath();
}

/** 45° 切角矩形路径（x/y 为左上角） */
function chamferBoxPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
): void {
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

function octagonPoints(radius: number, offsetDeg = 22.5): BaseVec2[] {
  const out: BaseVec2[] = [];
  for (let k = 0; k < 8; k += 1) {
    const a = (offsetDeg + k * 45) * DEG;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

function octagonPath(ctx: CanvasRenderingContext2D, radius: number, offsetDeg = 22.5): void {
  pathFromPoints(ctx, octagonPoints(radius, offsetDeg), 0);
}

function octagonRingPath(
  ctx: CanvasRenderingContext2D,
  outer: number,
  inner: number,
  offsetDeg = 22.5,
): void {
  ctx.beginPath();
  const o = octagonPoints(outer, offsetDeg);
  ctx.moveTo(o[0][0], o[0][1]);
  for (let i = 1; i < o.length; i += 1) ctx.lineTo(o[i][0], o[i][1]);
  ctx.closePath();
  const inn = octagonPoints(inner, offsetDeg);
  ctx.moveTo(inn[0][0], inn[0][1]);
  for (let i = 1; i < inn.length; i += 1) ctx.lineTo(inn[i][0], inn[i][1]);
  ctx.closePath();
}

/** 环形扇区多边形：外弧 a0→a1，内弧 a1→a0 */
function sectorPoints(
  rInner: number,
  rOuter: number,
  a0: number,
  a1: number,
  steps: number,
): BaseVec2[] {
  const outer = arcPoints(0, 0, rOuter, a0, a1, steps);
  const inner = arcPoints(0, 0, rInner, a1, a0, steps);
  return [...outer, ...inner];
}

/** 边缘带随机抖动的环形扇区（装甲缺口 / 平台破口） */
function jaggedSectorPoints(
  rng: () => number,
  rInner: number,
  rOuter: number,
  a0: number,
  a1: number,
  steps: number,
): BaseVec2[] {
  const pts: BaseVec2[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const a = a0 + (a1 - a0) * t;
    const r = rOuter + (rng() - 0.5) * 2.6;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  for (let i = steps; i >= 0; i -= 1) {
    const t = i / steps;
    const a = a0 + (a1 - a0) * t;
    const r = rInner + (rng() - 0.5) * 2.2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/* ───────────────────────── 材质小件 ───────────────────────── */

interface BevelStyle {
  seamWidth?: number;
  highlightAlpha?: number;
  grain?: boolean;
}

/** 精密沙盘通用块体：实色填充 → 内侧倒角高光（可叠加细拉丝）→ 深接缝外框 */
function fillBevel(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  fill: string,
  style: BevelStyle = {},
): void {
  const pal = BASE_ART_PALETTE;
  const seamWidth = style.seamWidth ?? 2.0;
  const highlightAlpha = style.highlightAlpha ?? 0.42;

  ctx.save();
  pathFn();
  ctx.fillStyle = fill;
  ctx.fill();

  ctx.save();
  pathFn();
  ctx.clip();
  if (style.grain) {
    for (let y = -126; y <= 126; y += 3.1) {
      ctx.strokeStyle = rgba(pal.highlight, 0.075);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-132, y);
      ctx.lineTo(132, y);
      ctx.stroke();
      ctx.strokeStyle = rgba(pal.seam, 0.05);
      ctx.beginPath();
      ctx.moveTo(-132, y + 0.9);
      ctx.lineTo(132, y + 0.9);
      ctx.stroke();
    }
  }
  pathFn();
  ctx.strokeStyle = rgba(pal.highlight, highlightAlpha);
  ctx.lineWidth = 2.1;
  ctx.stroke();
  ctx.restore();

  pathFn();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = seamWidth;
  ctx.stroke();
  ctx.restore();
}

function paintRivet(ctx: CanvasRenderingContext2D, x: number, y: number, radius = 1.15): void {
  const pal = BASE_ART_PALETTE;
  circlePath(ctx, x, y, radius);
  ctx.fillStyle = pal.ceramicShade;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 0.85;
  ctx.stroke();
  circlePath(ctx, x - radius * 0.24, y - radius * 0.24, radius * 0.36);
  ctx.fillStyle = rgba(pal.highlight, 0.82);
  ctx.fill();
}

function paintScorchBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number,
): void {
  const g = ctx.createRadialGradient(x, y, radius * 0.12, x, y, radius);
  g.addColorStop(0, `rgba(8, 6, 6, ${alpha})`);
  g.addColorStop(0.55, `rgba(10, 8, 8, ${alpha * 0.62})`);
  g.addColorStop(1, 'rgba(10, 8, 8, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

function paintEmber(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius * 3.2);
  g.addColorStop(0, 'rgba(253, 186, 116, 0.9)');
  g.addColorStop(0.35, 'rgba(251, 146, 60, 0.45)');
  g.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius * 3.2);
  ctx.fill();
  circlePath(ctx, x, y, radius);
  ctx.fillStyle = '#FDBA74';
  ctx.fill();
}

function paintSmokePuff(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  alpha: number,
): void {
  const g = ctx.createRadialGradient(x, y, radius * 0.08, x, y, radius);
  g.addColorStop(0, `rgba(51, 65, 85, ${alpha})`);
  g.addColorStop(0.55, `rgba(30, 41, 59, ${alpha * 0.72})`);
  g.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

/** 从 startR 半径处向核心方向延伸的折线裂纹 */
function paintCrack(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  startR: number,
  angle: number,
  length: number,
  pal: typeof BASE_ART_PALETTE,
): void {
  let r = startR;
  let a = angle;
  const pts: BaseVec2[] = [[Math.cos(a) * r, Math.sin(a) * r]];
  const segments = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < segments; i += 1) {
    r = Math.max(8, r - (length / segments) * (0.7 + rng() * 0.6));
    a += (rng() - 0.5) * 0.36;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.9;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(pts[0][0] + 0.8, pts[0][1] + 0.8);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0] + 0.8, pts[i][1] + 0.8);
  ctx.strokeStyle = rgba(pal.highlight, 0.18);
  ctx.lineWidth = 0.7;
  ctx.stroke();
  // 分叉细裂
  if (rng() > 0.3) {
    const mid = pts[Math.floor(pts.length / 2)];
    const ba = a + (rng() > 0.5 ? 1 : -1) * (0.5 + rng() * 0.35);
    const bl = length * (0.22 + rng() * 0.2);
    ctx.beginPath();
    ctx.moveTo(mid[0], mid[1]);
    ctx.lineTo(mid[0] + Math.cos(ba) * bl, mid[1] + Math.sin(ba) * bl);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
  ctx.restore();
}

/* ───────────────────────── 投影（世界对齐，不随旋转翻转） ───────────────────────── */

function paintPlatformShadow(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(2.5, 3.5, 76, 2.5, 3.5, 110);
  g.addColorStop(0, 'rgba(3, 8, 18, 0.52)');
  g.addColorStop(0.66, 'rgba(3, 8, 18, 0.36)');
  g.addColorStop(1, 'rgba(3, 8, 18, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, 2.5, 3.5, 110);
  ctx.fill();
}

function paintCoreShadow(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(2, 3, 40, 2, 3, 68);
  g.addColorStop(0, 'rgba(3, 8, 18, 0.55)');
  g.addColorStop(0.72, 'rgba(3, 8, 18, 0.32)');
  g.addColorStop(1, 'rgba(3, 8, 18, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, 2, 3, 68);
  ctx.fill();
}

function paintTurretShadow(ctx: CanvasRenderingContext2D): void {
  const g = ctx.createRadialGradient(2.5, 3.5, 10, 2.5, 3.5, 42);
  g.addColorStop(0, 'rgba(3, 8, 18, 0.5)');
  g.addColorStop(0.62, 'rgba(3, 8, 18, 0.3)');
  g.addColorStop(1, 'rgba(3, 8, 18, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, 2.5, 3.5, 42);
  ctx.fill();
}

/* ───────────────────────── 平台层 ───────────────────────── */

function paintPlatformLocal(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  level: BaseDamageLevel,
  showApron: boolean,
): void {
  const m = BASE_ART_MODEL.platform;
  const fac = BASE_ART_FACTIONS[side];
  const pal = BASE_ART_PALETTE;
  const state = baseDamageState(level);
  const wreck = level >= 4;
  const accent = fac.accent;
  const rng = mulberry32(0x51a7 + (side === 'player' ? 11 : 97) * 131 + level * 977);

  // 1. 外圈八角基座
  fillBevel(ctx, () => octagonPath(ctx, m.radius), pal.structure, {
    seamWidth: 2.6,
    highlightAlpha: 0.2,
  });
  octagonPath(ctx, m.radius - 1.5);
  ctx.strokeStyle = rgba(pal.mechanicalLight, 0.65);
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // 2. 甲板面：八角暗色机械甲板 + 八向分区微差 + 径向分缝
  octagonPath(ctx, m.deckRadius);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  ctx.save();
  octagonPath(ctx, m.deckRadius);
  ctx.clip();
  for (let k = 0; k < 8; k += 1) {
    const a0 = (22.5 + k * 45) * DEG;
    const a1 = (22.5 + (k + 1) * 45) * DEG;
    const pts: BaseVec2[] = [[0, 0], ...arcPoints(0, 0, m.deckRadius + 2, a0, a1, 8)];
    pathFromPoints(ctx, pts, 0);
    ctx.fillStyle =
      k % 2 === 0 ? rgba(mixHex(pal.mechanical, pal.mechanicalHi, 0.2), 0.9) : pal.mechanical;
    ctx.fill();
  }
  for (let k = 0; k < m.radialSeams; k += 1) {
    const a = (22.5 + k * 45) * DEG;
    const c = Math.cos(a);
    const s = Math.sin(a);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(c * 68.6, s * 68.6);
    ctx.lineTo(c * 82.4, s * 82.4);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.highlight, 0.2);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(c * 68.6 - s * 1.1, s * 68.6 + c * 1.1);
    ctx.lineTo(c * 82.2 - s * 1.1, s * 82.2 + c * 1.1);
    ctx.stroke();
  }
  circlePath(ctx, 0, 0, 68.6);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  // 3. 回转轴承环（62–68.2）：24 格刻度
  circlePath(ctx, 0, 0, m.bearingOuter);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  circlePath(ctx, 0, 0, m.bearingOuter - 1.3);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  circlePath(ctx, 0, 0, 65);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  circlePath(ctx, 0, 0, m.bearingInner);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  for (let k = 0; k < m.bearingTicks; k += 1) {
    const a = ((k * 360) / m.bearingTicks) * DEG;
    const long = k % m.bearingTickLongEvery === 0;
    const r0 = long ? m.bearingTickInner : m.bearingTickInner + 0.9;
    ctx.strokeStyle = long ? rgba(pal.ceramicShade, 0.95) : rgba(pal.mechanicalLight, 0.9);
    ctx.lineWidth = long ? 1.5 : 1.0;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * m.bearingTickOuter, Math.sin(a) * m.bearingTickOuter);
    ctx.stroke();
  }
  circlePath(ctx, 0, 0, m.bearingOuter - 1.0);
  ctx.strokeStyle = rgba(pal.highlight, 0.25);
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 4. 外圈警戒环（82.5–90.5）：阵营识别色斜纹
  ctx.save();
  octagonRingPath(ctx, m.hazardOuter, m.hazardInner);
  ctx.fillStyle = wreck ? '#161B26' : pal.structure;
  ctx.fill('evenodd');
  octagonRingPath(ctx, m.hazardOuter, m.hazardInner);
  ctx.clip('evenodd');
  ctx.save();
  ctx.rotate(45 * DEG);
  const pitch = m.hazardStripeWidth + m.hazardStripeGap;
  for (let x = -150; x <= 150; x += pitch) {
    ctx.fillStyle = rgba(accent, wreck ? 0.24 : 0.88);
    ctx.fillRect(x, -150, m.hazardStripeWidth, 300);
  }
  ctx.restore();
  ctx.restore();
  octagonPath(ctx, m.hazardOuter);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  octagonPath(ctx, m.hazardInner);
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.0;
  ctx.stroke();
  octagonPath(ctx, m.hazardOuter - 1.4);
  ctx.strokeStyle = rgba(pal.highlight, 0.22);
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // 5. 甲板八向功能件
  // 5.1 正面（+X）方位标记：暗色底板 + 阵营色双段箭头
  {
    const fm = m.frontMarker;
    const w = fm.toR - fm.fromR;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, fm.fromR, -fm.halfWidth, w, fm.halfWidth * 2, fm.chamfer),
      pal.mechanicalHi,
      { seamWidth: 1.4, highlightAlpha: 0.34 },
    );
    chamferBoxPath(ctx, fm.fromR + 2.2, -3.2, 2.0, 6.4, 0.6);
    ctx.fillStyle = wreck ? pal.mechanicalLight : accent;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = wreck ? pal.mechanicalLight : accent;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(fm.fromR + 5.8, -4.6);
    ctx.lineTo(fm.fromR + 8.6, 0);
    ctx.lineTo(fm.fromR + 5.8, 4.6);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.highlight, wreck ? 0.15 : 0.55);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(fm.fromR + 6.6, -4.1);
    ctx.lineTo(fm.fromR + 9.0, 0);
    ctx.stroke();
  }
  // 5.2 背面（180°）供电电容舱
  ctx.save();
  ctx.rotate(Math.PI);
  {
    const rp = m.rearPowerUnit;
    const w = rp.toR - rp.fromR;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, rp.fromR, -rp.halfWidth, w, rp.halfWidth * 2, rp.chamfer),
      pal.mechanical,
      { seamWidth: 1.6, highlightAlpha: 0.28 },
    );
    for (const bx of [rp.fromR + 3.0, rp.fromR + 6.4]) {
      chamferBoxPath(ctx, bx, -5.2, 2.4, 10.4, 0.8);
      ctx.fillStyle = pal.mechanicalHi;
      ctx.fill();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 1.0;
      ctx.stroke();
      ctx.fillStyle = wreck ? pal.mechanicalLight : rgba(accent, 0.92);
      ctx.fillRect(bx + 0.7, -3.6, 1.0, 7.2);
    }
  }
  ctx.restore();
  // 5.3 两翼（±90°）接线盒
  for (const a of [Math.PI / 2, -Math.PI / 2]) {
    ctx.save();
    ctx.rotate(a);
    const sj = m.sideJunction;
    const w = sj.toR - sj.fromR;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, sj.fromR, -sj.halfWidth, w, sj.halfWidth * 2, sj.chamfer),
      pal.mechanicalHi,
      { seamWidth: 1.3, highlightAlpha: 0.3 },
    );
    for (let i = 0; i < 3; i += 1) {
      ctx.fillStyle = pal.seam;
      ctx.fillRect(sj.fromR + 1.8 + i * 2.1, -3.6, 1.1, 7.2);
      ctx.fillStyle = rgba(pal.highlight, 0.14);
      ctx.fillRect(sj.fromR + 2.9 + i * 2.1, -3.6, 0.5, 7.2);
    }
    circlePath(ctx, sj.toR - 1.5, 0, 1.1);
    ctx.fillStyle = wreck ? pal.mechanicalLight : accent;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.restore();
  }
  // 5.4 四角检修盖板
  for (const deg of [45, 135, 225, 315]) {
    ctx.save();
    ctx.rotate(deg * DEG);
    const ch = m.cornerHatch;
    const w = ch.toR - ch.fromR;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, ch.fromR, -ch.halfWidth, w, ch.halfWidth * 2, ch.chamfer),
      pal.mechanical,
      { seamWidth: 1.1, highlightAlpha: 0.22 },
    );
    paintRivet(ctx, ch.fromR + 2.0, 0, 1.15);
    paintRivet(ctx, ch.toR - 2.0, 0, 1.15);
    ctx.restore();
  }

  // 6. 八角顶点锚固块
  for (let k = 0; k < m.anchorCount; k += 1) {
    ctx.save();
    ctx.rotate((22.5 + k * 45) * DEG);
    ctx.translate(m.anchorOrbit, 0);
    const half = m.anchorSize / 2;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, -half, -half, m.anchorSize, m.anchorSize, m.anchorChamfer),
      pal.mechanicalHi,
      { seamWidth: 1.5, highlightAlpha: 0.32 },
    );
    paintRivet(ctx, 0, 0, 1.9);
    ctx.restore();
  }

  // 7. 外沿方位灯（8 颗）
  for (let k = 0; k < m.rimLights; k += 1) {
    ctx.save();
    ctx.rotate(k * 45 * DEG);
    ctx.translate(m.rimLightOrbit, 0);
    chamferBoxPath(
      ctx,
      -m.rimLightWidth / 2,
      -m.rimLightHeight / 2,
      m.rimLightWidth,
      m.rimLightHeight,
      0.6,
    );
    ctx.fillStyle = wreck ? pal.mechanicalLight : k % 2 === 0 ? accent : fac.accentLight;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.fillStyle = rgba(pal.highlight, wreck ? 0.15 : 0.6);
    ctx.fillRect(-m.rimLightWidth / 2 + 0.5, -m.rimLightHeight / 2 + 0.6, m.rimLightWidth - 1, 0.7);
    ctx.restore();
  }

  // 8. 战损：焦痕 → 破口 → 裂纹 → 整体熏黑
  const scorchCount = Math.min(7, Math.ceil(state.scorch * 0.65));
  for (let i = 0; i < scorchCount; i += 1) {
    const a = rng() * TAU;
    const r = 70 + rng() * 20;
    const rad = 7 + rng() * 9;
    paintScorchBlob(ctx, Math.cos(a) * r, Math.sin(a) * r, rad, (0.4 + rng() * 0.24) * (wreck ? 1 : 0.82));
  }
  const breachCount = Math.min(4, Math.ceil(state.missingChunks * 0.6));
  for (let i = 0; i < breachCount; i += 1) {
    const a = rng() * TAU;
    const half = (7 + rng() * 7) * DEG;
    const outer = 97 + rng() * 3;
    const inner = 79 + rng() * 5;
    const pts: BaseVec2[] = [];
    for (let j = 0; j <= 5; j += 1) {
      const t = j / 5;
      const ang = a - half + 2 * half * t;
      const rr = outer - rng() * 3;
      pts.push([Math.cos(ang) * rr, Math.sin(ang) * rr]);
    }
    for (let j = 5; j >= 0; j -= 1) {
      const t = j / 5;
      const ang = a - half + 2 * half * t;
      const rr = inner + rng() * 3;
      pts.push([Math.cos(ang) * rr, Math.sin(ang) * rr]);
    }
    pathFromPoints(ctx, pts, 0);
    ctx.fillStyle = '#080D18';
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.save();
    pathFromPoints(ctx, pts, 0);
    ctx.clip();
    ctx.strokeStyle = rgba(pal.mechanicalHi, 0.85);
    ctx.lineWidth = 1.2;
    for (const rr of [85, 89, 93]) {
      ctx.beginPath();
      ctx.arc(0, 0, rr, a - half, a + half);
      ctx.stroke();
    }
    ctx.restore();
    for (let j = 0; j < 4; j += 1) {
      const da = a + (rng() - 0.5) * 0.55;
      const dr = 66 + rng() * 26;
      const sz = 1.6 + rng() * 2.2;
      const cx = Math.cos(da) * dr;
      const cy = Math.sin(da) * dr;
      ctx.beginPath();
      ctx.moveTo(cx + sz, cy - sz * 0.4);
      ctx.lineTo(cx - sz * 0.6, cy + sz * 0.8);
      ctx.lineTo(cx - sz * 0.8, cy - sz * 0.7);
      ctx.closePath();
      ctx.fillStyle = rng() > 0.5 ? pal.mechanicalHi : pal.debris;
      ctx.fill();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
  const crackCount = Math.min(8, Math.ceil(state.cracks * 0.55));
  for (let i = 0; i < crackCount; i += 1) {
    paintCrack(ctx, rng, 91 + rng() * 4, rng() * TAU, 12 + rng() * 16, pal);
  }
  if (level >= 3) {
    const a = level >= 4 ? 0.46 : 0.22;
    const g = ctx.createRadialGradient(0, 0, 24, 0, 0, 96);
    g.addColorStop(0, `rgba(8, 6, 6, ${a})`);
    g.addColorStop(0.7, `rgba(8, 6, 6, ${a * 0.75})`);
    g.addColorStop(1, `rgba(8, 6, 6, ${a * 0.45})`);
    ctx.fillStyle = g;
    circlePath(ctx, 0, 0, 96);
    ctx.fill();
  }

  // 9. 前方停机坪（出生点）引导标记：距离 2.6 格 = 104
  if (showApron) {
    const ap = m.apron;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 中心虚线（在出生准星两侧断开）
    ctx.strokeStyle = rgba(accent, wreck ? 0.28 : 0.58);
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(ap.dashFrom, 0);
    ctx.lineTo(ap.distance - ap.reticleArm - 2.5, 0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ap.distance + ap.reticleArm + 2.5, 0);
    ctx.lineTo(ap.dashTo, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    // 停机坪角标
    ctx.strokeStyle = rgba(accent, wreck ? 0.3 : 0.78);
    ctx.lineWidth = 1.9;
    for (const s of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(ap.bracketFromX, s * ap.bracketHalfHeight);
      ctx.lineTo(ap.bracketToX, s * ap.bracketHalfHeight);
      ctx.lineTo(ap.bracketToX, s * ap.bracketTickY);
      ctx.stroke();
    }
    // 出生点准星（菱形 + 圆环）
    ctx.translate(ap.distance, 0);
    circlePath(ctx, 0, 0, ap.reticleRadius);
    ctx.fillStyle = rgba(accent, wreck ? 0.08 : 0.2);
    ctx.fill();
    ctx.strokeStyle = rgba(accent, wreck ? 0.3 : 0.85);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -2.4);
    ctx.lineTo(2.4, 0);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-2.4, 0);
    ctx.closePath();
    ctx.fillStyle = wreck ? pal.mechanicalLight : fac.accentLight;
    ctx.fill();
    ctx.restore();
  }
}

/* ───────────────────────── 核心堡垒层 ───────────────────────── */

/** 已毁残骸：中心插口塌陷成焦黑反应堆坑 */
function paintWreckSocket(
  ctx: CanvasRenderingContext2D,
  pal: typeof BASE_ART_PALETTE,
  rng: () => number,
): void {
  const pts: BaseVec2[] = [];
  const n = 18;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * TAU;
    const r = 21.5 + (rng() - 0.5) * 5.2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  pathFromPoints(ctx, pts, 0);
  ctx.fillStyle = '#070C17';
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.save();
  pathFromPoints(ctx, pts, 0);
  ctx.clip();
  // 断裂的基座内环
  ctx.strokeStyle = rgba(pal.mechanicalHi, 0.9);
  ctx.lineWidth = 1.6;
  for (const rr of [9.5, 15.5]) {
    ctx.beginPath();
    ctx.arc(0, 0, rr, 0.4, 2.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, rr, 3.3, 5.0);
    ctx.stroke();
  }
  // 死寂的反应堆芯
  circlePath(ctx, 0, 0, 6.5);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.mechanicalLight;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // 坑内余温
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
  g.addColorStop(0, 'rgba(249, 115, 22, 0.42)');
  g.addColorStop(0.5, 'rgba(180, 60, 20, 0.2)');
  g.addColorStop(1, 'rgba(120, 40, 10, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, 0, 0, 22);
  ctx.fill();
  ctx.restore();
}

function paintCoreLocal(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  level: BaseDamageLevel,
  glowPulse: number | undefined,
): void {
  const m = BASE_ART_MODEL.core;
  const fac = BASE_ART_FACTIONS[side];
  const pal = BASE_ART_PALETTE;
  const state = baseDamageState(level);
  const wreck = level >= 4;
  const accent = fac.accent;
  const pulse = clamp01(glowPulse ?? 0.5);
  const glow = clamp01(state.glow * (0.82 + 0.36 * pulse));
  const rng = mulberry32(0xc0de + (side === 'player' ? 7 : 53) * 173 + level * 613);

  // 1. 外圈暗色壳（装甲缺口与瓣间缝隙透出结构暗部）
  circlePath(ctx, 0, 0, m.outerShellRadius);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // 2. 8 片陶瓷装甲瓣（偶数位陶瓷亮面，奇数位陶瓷暗面）
  const missingOrder = [2, 6, 1, 5, 3, 7, 0, 4];
  const missing = new Set<number>(missingOrder.slice(0, Math.min(missingOrder.length, state.missingChunks)));
  const spanHalf = (m.petalSpanDeg / 2) * DEG;
  for (let k = 0; k < m.petals; k += 1) {
    const center = k * (360 / m.petals) * DEG;
    const a0 = center - spanHalf;
    const a1 = center + spanHalf;
    if (missing.has(k)) {
      // 装甲瓣崩落：锯齿破口 + 外露骨架肋条
      const pts = jaggedSectorPoints(rng, m.petalInner - 0.6, m.petalOuter + 0.4, a0 + 1.2 * DEG, a1 - 1.2 * DEG, 5);
      pathFromPoints(ctx, pts, 0);
      ctx.fillStyle = pal.void;
      ctx.fill();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.save();
      pathFromPoints(ctx, pts, 0);
      ctx.clip();
      ctx.strokeStyle = rgba(pal.mechanicalHi, 0.92);
      ctx.lineWidth = 1.4;
      for (const rr of [49.5, 54]) {
        ctx.beginPath();
        ctx.arc(0, 0, rr, a0, a1);
        ctx.stroke();
      }
      for (let j = 1; j <= 3; j += 1) {
        const ang = a0 + ((a1 - a0) * j) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * (m.petalInner - 1), Math.sin(ang) * (m.petalInner - 1));
        ctx.lineTo(Math.cos(ang) * (m.petalOuter + 1), Math.sin(ang) * (m.petalOuter + 1));
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }
    const pts = sectorPoints(m.petalInner, m.petalOuter, a0, a1, 6);
    const even = k % 2 === 0;
    fillBevel(
      ctx,
      () => pathFromPoints(ctx, pts, m.petalCornerRadius),
      even ? pal.ceramic : pal.ceramicShade,
      { seamWidth: 2.1, highlightAlpha: even ? 0.58 : 0.34, grain: true },
    );
    for (let b = 0; b < m.petalBolts; b += 1) {
      const a = center + (b === 0 ? -11.5 : 11.5) * DEG;
      paintRivet(ctx, Math.cos(a) * m.boltOrbit, Math.sin(a) * m.boltOrbit, 1.65);
    }
    if (k === 0) {
      // 正面装甲瓣：阵营色前向箭头
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = wreck ? pal.mechanicalLight : accent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(52.2, -4.6);
      ctx.lineTo(55.8, 0);
      ctx.lineTo(52.2, 4.6);
      ctx.stroke();
      ctx.strokeStyle = rgba(pal.highlight, wreck ? 0.12 : 0.6);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(53.1, -4.1);
      ctx.lineTo(56.2, 0);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 3. 内圈八角陶瓷领环（32–44.8）
  const collarPts = octagonPoints(m.collarOuter, 22.5);
  fillBevel(ctx, () => pathFromPoints(ctx, collarPts, 1.4), pal.ceramic, {
    seamWidth: 2.3,
    highlightAlpha: 0.58,
    grain: true,
  });
  for (let k = 0; k < m.collarGrooves; k += 1) {
    const a = (22.5 + k * 45) * DEG;
    const c = Math.cos(a);
    const s = Math.sin(a);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(c * 33.4, s * 33.4);
    ctx.lineTo(c * 37.9, s * 37.9);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.highlight, 0.35);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(c * 33.8 - s * 0.9, s * 33.8 + c * 0.9);
    ctx.lineTo(c * 37.9 - s * 0.9, s * 37.9 + c * 0.9);
    ctx.stroke();
    paintRivet(ctx, c * m.collarBoltOrbit, s * m.collarBoltOrbit, 1.7);
  }

  // 4. 四条正交能量导管（暗槽 + 阵营色能量线 + 端节点）
  const energized = glow > 0.02;
  const hotLine = mixHex(accent, '#FFFFFF', 0.62);
  for (const deg of m.conduitAnglesDeg) {
    const a = deg * DEG;
    const c = Math.cos(a);
    const s = Math.sin(a);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = m.conduitWidth;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(c * 32.2, s * 32.2);
    ctx.lineTo(c * 44.2, s * 44.2);
    ctx.stroke();
    ctx.strokeStyle = energized ? rgba(accent, 0.3 + 0.65 * glow) : rgba(pal.mechanicalLight, 0.5);
    ctx.lineWidth = m.conduitEnergyWidth;
    ctx.beginPath();
    ctx.moveTo(c * 32.6, s * 32.6);
    ctx.lineTo(c * 43.6, s * 43.6);
    ctx.stroke();
    if (energized) {
      ctx.strokeStyle = rgba(hotLine, 0.8 * glow);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(c * 32.6, s * 32.6);
      ctx.lineTo(c * 43.6, s * 43.6);
      ctx.stroke();
    }
    circlePath(ctx, c * 43.2, s * 43.2, 2.0);
    ctx.fillStyle = energized ? rgba(accent, 0.45 + 0.55 * glow) : pal.mechanicalLight;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // 5. 反应堆环槽（24–32）+ 四段式阵营色光环
  circlePath(ctx, 0, 0, m.reactorOuter);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  circlePath(ctx, 0, 0, m.reactorOuter - 1.4);
  ctx.strokeStyle = rgba(pal.mechanicalHi, 0.95);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  circlePath(ctx, 0, 0, 29.8);
  ctx.fillStyle = pal.mechanical;
  ctx.fill();
  if (glow > 0.01) {
    const g = ctx.createRadialGradient(0, 0, 15, 0, 0, 40);
    g.addColorStop(0, rgba(accent, 0.36 * glow));
    g.addColorStop(0.45, rgba(accent, 0.18 * glow));
    g.addColorStop(1, rgba(accent, 0));
    ctx.fillStyle = g;
    circlePath(ctx, 0, 0, 40);
    ctx.fill();
  }
  const halfArc = (m.reactorArcSpanDeg / 2) * DEG;
  for (let k = 0; k < m.reactorArcs; k += 1) {
    const center = k * (TAU / m.reactorArcs);
    const a0 = center - halfArc;
    const a1 = center + halfArc;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, m.reactorRingRadius, a0, a1);
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = m.reactorRingWidth + 3.4;
    ctx.stroke();
    if (glow > 0.02) {
      ctx.beginPath();
      ctx.arc(0, 0, m.reactorRingRadius, a0, a1);
      ctx.strokeStyle = rgba(accent, 0.28 + 0.72 * glow);
      ctx.lineWidth = m.reactorRingWidth;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, m.reactorRingRadius, a0, a1);
      ctx.strokeStyle = rgba(hotLine, 0.88 * glow);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, m.reactorRingRadius, a0, a1);
      ctx.strokeStyle = pal.mechanicalHi;
      ctx.lineWidth = m.reactorRingWidth - 0.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, m.reactorRingRadius, a0, a1);
      ctx.strokeStyle = 'rgba(124, 45, 18, 0.5)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }
  for (let k = 0; k < m.reactorClamps; k += 1) {
    ctx.save();
    ctx.rotate((45 + k * 90) * DEG);
    ctx.translate(m.reactorRingRadius, 0);
    fillBevel(ctx, () => chamferBoxPath(ctx, -4.4, -4.8, 8.8, 9.6, 2.0), pal.mechanicalHi, {
      seamWidth: 1.3,
      highlightAlpha: 0.34,
    });
    paintRivet(ctx, 0, 0, 1.5);
    ctx.restore();
  }

  // 6. 中心炮塔插口（已毁时替换为塌陷残坑）
  if (wreck) {
    paintWreckSocket(ctx, pal, rng);
  } else {
    circlePath(ctx, 0, 0, m.socketRadius);
    ctx.fillStyle = pal.structure;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    circlePath(ctx, 0, 0, 22.4);
    ctx.strokeStyle = pal.mechanicalHi;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    circlePath(ctx, 0, 0, 20.8);
    ctx.fillStyle = pal.mechanical;
    ctx.fill();
    for (let k = 0; k < 12; k += 1) {
      const a = k * 30 * DEG;
      ctx.strokeStyle = rgba(pal.mechanicalLight, 0.9);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 17.6, Math.sin(a) * 17.6);
      ctx.lineTo(Math.cos(a) * 20.2, Math.sin(a) * 20.2);
      ctx.stroke();
    }
    circlePath(ctx, 0, 0, m.hubRadius + 0.2);
    ctx.fillStyle = pal.structure;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    circlePath(ctx, 0, 0, m.hubRadius - 2.6);
    ctx.strokeStyle = rgba(pal.mechanicalHi, 0.95);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    for (let k = 0; k < 4; k += 1) {
      const a = (45 + k * 90) * DEG;
      circlePath(ctx, Math.cos(a) * 16.5, Math.sin(a) * 16.5, 1.9);
      ctx.fillStyle = energized ? rgba(accent, 0.4 + 0.6 * glow) : pal.mechanicalLight;
      ctx.fill();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  }

  // 7. 战损叠加：焦痕 → 裂纹 → 残骸压暗 / 火光 → 余烬 → 烟雾
  const scorchCount = Math.min(8, state.scorch);
  for (let i = 0; i < scorchCount; i += 1) {
    const a = rng() * TAU;
    const r = 22 + rng() * 34;
    const rad = 7 + rng() * 8;
    paintScorchBlob(ctx, Math.cos(a) * r, Math.sin(a) * r, rad, 0.36 + rng() * 0.24);
  }
  for (let i = 0; i < state.cracks; i += 1) {
    paintCrack(ctx, rng, 54 + rng() * 4, rng() * TAU, 18 + rng() * 16, pal);
  }
  if (wreck) {
    const g = ctx.createRadialGradient(0, 0, 10, 0, 0, 60);
    g.addColorStop(0, 'rgba(8, 6, 6, 0.34)');
    g.addColorStop(0.75, 'rgba(8, 6, 6, 0.22)');
    g.addColorStop(1, 'rgba(8, 6, 6, 0.08)');
    ctx.fillStyle = g;
    circlePath(ctx, 0, 0, 60);
    ctx.fill();
    const fg = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
    fg.addColorStop(0, 'rgba(249, 115, 22, 0.42)');
    fg.addColorStop(0.5, 'rgba(180, 60, 20, 0.18)');
    fg.addColorStop(1, 'rgba(120, 40, 10, 0)');
    ctx.fillStyle = fg;
    circlePath(ctx, 0, 0, 24);
    ctx.fill();
  }
  for (let i = 0; i < state.embers; i += 1) {
    const a = rng() * TAU;
    const r = wreck ? 6 + rng() * 22 : 14 + rng() * 42;
    paintEmber(ctx, Math.cos(a) * r, Math.sin(a) * r, 0.9 + rng() * 1.1);
  }
  if (state.smoke > 0.01) {
    const puffs = wreck ? 6 : 4;
    for (let i = 0; i < puffs; i += 1) {
      const a = rng() * TAU;
      const r = rng() * (wreck ? 16 : 12);
      const rad = (wreck ? 16 : 12) + rng() * 10;
      paintSmokePuff(ctx, Math.cos(a) * r - 4, Math.sin(a) * r - 5, rad, 0.24 * state.smoke);
    }
  }
}

/* ───────────────────────── 防御炮塔层 ───────────────────────── */

function paintTurretLocal(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  level: BaseDamageLevel,
  recoil: number,
  fireState: Readonly<WeaponFireVisualState> | undefined,
): void {
  if (level >= 4) return;
  const m = BASE_ART_MODEL.turret;
  const fac = BASE_ART_FACTIONS[side];
  const pal = BASE_ART_PALETTE;
  const accent = fac.accent;

  // 1. 齿环基座（压在核心中心插口上）
  circlePath(ctx, 0, 0, m.barbetteRadius);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 2.0;
  ctx.stroke();
  circlePath(ctx, 0, 0, 21.8);
  ctx.fillStyle = pal.mechanicalHi;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (let k = 0; k < 16; k += 1) {
    const a = k * 22.5 * DEG;
    ctx.strokeStyle = rgba(pal.mechanicalLight, 0.95);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 21.2, Math.sin(a) * 21.2);
    ctx.lineTo(Math.cos(a) * 23.0, Math.sin(a) * 23.0);
    ctx.stroke();
  }

  // 2. 尾部配重 / 电源舱
  const cw = m.counterweight;
  fillBevel(
    ctx,
    () => chamferBoxPath(ctx, cw.rearX, -cw.halfWidth, cw.frontX - cw.rearX, cw.halfWidth * 2, cw.chamfer),
    pal.mechanical,
    { seamWidth: 1.8, highlightAlpha: 0.26 },
  );
  for (let i = 0; i < 3; i += 1) {
    const x = cw.rearX + 2.6 + i * 2.6;
    ctx.fillStyle = pal.seam;
    ctx.fillRect(x, -6.8, 1.3, 13.6);
    ctx.fillStyle = rgba(pal.highlight, 0.14);
    ctx.fillRect(x + 1.3, -6.8, 0.6, 13.6);
  }
  chamferBoxPath(ctx, cw.frontX - 3.6, -6.2, 1.9, 12.4, 0.5);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 0.7;
  ctx.stroke();

  // 3. 左右侧挂缓冲 / 供弹鼓
  for (const d of m.drums) {
    circlePath(ctx, d.x, d.y, d.radius + 0.8);
    ctx.fillStyle = pal.structure;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    circlePath(ctx, d.x, d.y, d.radius);
    ctx.fillStyle = pal.mechanicalHi;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    for (let k = 0; k < 6; k += 1) {
      const a = k * 60 * DEG;
      ctx.strokeStyle = rgba(pal.mechanicalLight, 0.85);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(d.x + Math.cos(a) * d.radius * 0.66, d.y + Math.sin(a) * d.radius * 0.66);
      ctx.lineTo(d.x + Math.cos(a) * d.radius * 0.92, d.y + Math.sin(a) * d.radius * 0.92);
      ctx.stroke();
    }
    circlePath(ctx, d.x, d.y, d.radius * 0.68);
    ctx.strokeStyle = rgba(accent, 0.9);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    circlePath(ctx, d.x, d.y, d.radius * 0.56);
    ctx.fillStyle = pal.ceramicShade;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    paintRivet(ctx, d.x, d.y, 1.5);
  }

  // 4. 八角切面炮房
  const hp = baseTurretHousingPoints(m.housing);
  fillBevel(ctx, () => pathFromPoints(ctx, hp, 1.2), pal.ceramic, {
    seamWidth: 2.4,
    highlightAlpha: 0.58,
    grain: true,
  });

  // 5. 顶部装甲板
  const rf = m.roofPlate;
  fillBevel(
    ctx,
    () => chamferBoxPath(ctx, rf.fromX, -rf.halfWidth, rf.toX - rf.fromX, rf.halfWidth * 2, rf.chamfer),
    pal.ceramicShade,
    { seamWidth: 1.8, highlightAlpha: 0.34, grain: true },
  );

  // 6. 炮座导槽（标准炮防盾下方的深色凹槽）
  const gt = m.gunTrough;
  fillBevel(
    ctx,
    () => chamferBoxPath(ctx, gt.fromX, -gt.halfWidth, gt.toX - gt.fromX, gt.halfWidth * 2, gt.chamfer),
    pal.mechanicalHi,
    { seamWidth: 1.6, highlightAlpha: 0.24 },
  );

  // 7. 两侧颊甲 + 阵营识别条
  const ch = m.cheek;
  for (const s of [-1, 1] as const) {
    const yTop = s === 1 ? ch.y - ch.halfHeight : -ch.y - ch.halfHeight;
    fillBevel(
      ctx,
      () => chamferBoxPath(ctx, ch.fromX, yTop, ch.toX - ch.fromX, ch.halfHeight * 2, 2.0),
      pal.ceramicShade,
      { seamWidth: 1.5, highlightAlpha: 0.32 },
    );
    chamferBoxPath(ctx, -19, s * ch.y - 1.5, 8.5, 3.0, 0.9);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.strokeStyle = pal.seam;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.fillStyle = rgba(pal.highlight, 0.45);
    ctx.fillRect(-18.2, s * ch.y - 1.0, 6.8, 0.8);
  }

  // 8. 前肩：左光学火控探头 / 右散热格栅
  const vp = m.ventPod;
  const podW = vp.toX - vp.fromX;
  const podH = vp.halfWidth * 2;
  const ventCenterY = -m.optics.y;
  fillBevel(
    ctx,
    () => chamferBoxPath(ctx, vp.fromX, m.optics.y - vp.halfWidth, podW, podH, 2.0),
    pal.mechanicalHi,
    { seamWidth: 1.4, highlightAlpha: 0.3 },
  );
  circlePath(ctx, m.optics.x, m.optics.y, m.optics.radius);
  ctx.fillStyle = pal.structure;
  ctx.fill();
  ctx.strokeStyle = pal.seam;
  ctx.lineWidth = 1.1;
  ctx.stroke();
  circlePath(ctx, m.optics.x, m.optics.y, m.optics.radius - 0.9);
  ctx.fillStyle = fac.accentLight;
  ctx.fill();
  ctx.strokeStyle = rgba(accent, 0.9);
  ctx.lineWidth = 0.6;
  ctx.stroke();
  circlePath(ctx, m.optics.x - 0.5, m.optics.y - 0.5, 0.55);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fill();
  fillBevel(
    ctx,
    () => chamferBoxPath(ctx, vp.fromX, ventCenterY - vp.halfWidth, podW, podH, 2.0),
    pal.mechanicalHi,
    { seamWidth: 1.4, highlightAlpha: 0.3 },
  );
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = pal.seam;
    ctx.fillRect(vp.fromX + 1.8 + i * 2.4, ventCenterY - 2.2, 1.1, 4.4);
    ctx.fillStyle = rgba(pal.highlight, 0.16);
    ctx.fillRect(vp.fromX + 2.9 + i * 2.4, ventCenterY - 2.2, 0.5, 4.4);
  }
  circlePath(ctx, vp.toX - 1.6, ventCenterY, 0.9);
  ctx.fillStyle = accent;
  ctx.fill();

  // 9. 炮房铆钉
  for (const [bx, by] of [
    [-23.2, -15.8],
    [-23.2, 15.8],
    [11.4, -18.4],
    [11.4, 18.4],
  ] as const) {
    paintRivet(ctx, bx, by, 1.65);
  }

  // 10. 武器：复用标准炮美术；有开炮反馈时叠加后坐、炮口焰、抛壳与装填机械反馈
  if (fireState) {
    paintWeaponFire(ctx, m.weaponId, fireState, {
      centerX: 0,
      centerY: 0,
      scale: m.weaponScale,
      rotation: 0,
      shadow: false,
    });
  } else {
    paintWeapon(ctx, m.weaponId, {
      centerX: 0,
      centerY: 0,
      scale: m.weaponScale,
      rotation: 0,
      recoil: clamp01(recoil),
      shadow: false,
    });
  }

  // 11. 炮塔战损叠加（1–3 档，只落在炮房边缘，不遮挡炮管）
  if (level >= 1) {
    paintScorchBlob(ctx, -22, -13, 11, 0.34);
    if (level >= 2) {
      paintScorchBlob(ctx, 12, 14, 10, 0.34);
      ctx.save();
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-25, -15.5);
      ctx.lineTo(-21, -12.2);
      ctx.lineTo(-22.4, -8.6);
      ctx.stroke();
      ctx.strokeStyle = rgba(pal.highlight, 0.2);
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(-24.2, -15.2);
      ctx.lineTo(-20.6, -12.0);
      ctx.stroke();
      ctx.restore();
    }
    if (level >= 3) {
      paintEmber(ctx, -29, 9.5, 1.5);
      paintEmber(ctx, 20, -12, 1.2);
    }
  }
}

/* ───────────────────────── 对外绘制 API ───────────────────────── */

export interface BasePaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 256 母版像素，2 = 512 像素 */
  scale?: number;
  /**
   * 整座基地朝向（世界角，0 = 正面朝 +X）。
   * 对 paintBaseTurret 单独调用时，rotation 即炮塔朝向。
   */
  rotation?: number;
  /** 炮塔世界朝向（仅 paintBase 使用；缺省 = rotation，即炮口朝基地正前方） */
  turretAngle?: number;
  /** 归一化后坐量 0–1（无 fireState 时传给标准炮美术） */
  recoil?: number;
  /** 开炮机械反馈快照（传入后由 paintWeaponFire 绘制炮口焰 / 开膛 / 抛壳等） */
  fireState?: Readonly<WeaponFireVisualState>;
  /** 受损档位 0–4（4 = 已毁残骸，不绘制炮塔） */
  damageLevel?: BaseDamageLevel;
  /** 反应堆辉光脉动 0–1（0.5 为基准，可做呼吸闪烁） */
  glowPulse?: number;
  /** 是否绘制柔和地面投影，默认 true */
  shadow?: boolean;
  /** 是否绘制前方停机坪引导标记，默认 true */
  showApron?: boolean;
}

function resolveTransform(options: BasePaintOptions): { cx: number; cy: number; scale: number } {
  const scale = options.scale ?? 1;
  return {
    cx: options.centerX ?? BASE_ART_ANCHOR[0] * scale,
    cy: options.centerY ?? BASE_ART_ANCHOR[1] * scale,
    scale,
  };
}

/** 平台层：八角警戒基座 + 停机坪引导标记（不绘制核心与炮塔） */
export function paintBasePlatform(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  options: BasePaintOptions = {},
): void {
  const level = clampLevel(options.damageLevel);
  const { cx, cy, scale } = resolveTransform(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (options.shadow !== false) paintPlatformShadow(ctx);
  ctx.rotate(options.rotation ?? 0);
  paintPlatformLocal(ctx, side, level, options.showApron !== false);
  ctx.restore();
}

/** 核心堡垒层：8 片陶瓷装甲瓣 + 反应堆光环 + 中心插口（不绘制平台与炮塔） */
export function paintBaseCore(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  options: BasePaintOptions = {},
): void {
  const level = clampLevel(options.damageLevel);
  const { cx, cy, scale } = resolveTransform(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (options.shadow !== false) paintCoreShadow(ctx);
  ctx.rotate(options.rotation ?? 0);
  paintCoreLocal(ctx, side, level, options.glowPulse);
  ctx.restore();
}

/** 静态底座层 = 平台 + 核心（含受损档位与已毁残骸，不含炮塔） */
export function paintBaseDeck(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  options: BasePaintOptions = {},
): void {
  const level = clampLevel(options.damageLevel);
  const { cx, cy, scale } = resolveTransform(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (options.shadow !== false) {
    paintPlatformShadow(ctx);
    paintCoreShadow(ctx);
  }
  ctx.rotate(options.rotation ?? 0);
  paintPlatformLocal(ctx, side, level, options.showApron !== false);
  paintCoreLocal(ctx, side, level, options.glowPulse);
  ctx.restore();
}

/** 防御炮塔层：独立回转图层（rotation = 炮塔朝向；已毁档位不绘制） */
export function paintBaseTurret(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  options: BasePaintOptions = {},
): void {
  const level = clampLevel(options.damageLevel);
  if (level >= 4) return;
  const { cx, cy, scale } = resolveTransform(options);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (options.shadow !== false) paintTurretShadow(ctx);
  ctx.rotate(options.rotation ?? 0);
  paintTurretLocal(ctx, side, level, options.recoil ?? 0, options.fireState);
  ctx.restore();
}

/**
 * 完整基地：静态底座（平台 + 核心）+ 回转炮塔。
 * rotation = 基地朝向（世界角）；turretAngle = 炮塔朝向（世界角，缺省 = rotation）。
 * damageLevel = 4 时自动只画残骸、不画炮塔。
 */
export function paintBase(
  ctx: CanvasRenderingContext2D,
  side: BaseSide,
  options: BasePaintOptions = {},
): void {
  const level = clampLevel(options.damageLevel);
  const rotation = options.rotation ?? 0;
  const turretAngle = options.turretAngle ?? rotation;
  const { cx, cy, scale } = resolveTransform(options);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  if (options.shadow !== false) {
    paintPlatformShadow(ctx);
    paintCoreShadow(ctx);
    if (level < 4) paintTurretShadow(ctx);
  }
  ctx.rotate(rotation);
  paintPlatformLocal(ctx, side, level, options.showApron !== false);
  paintCoreLocal(ctx, side, level, options.glowPulse);
  ctx.restore();

  if (level < 4) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.rotate(turretAngle);
    paintTurretLocal(ctx, side, level, options.recoil ?? 0, options.fireState);
    ctx.restore();
  }
}

/* ───────────────────────── 画布渲染（浏览器） ───────────────────────── */

export type BaseRenderLayer = 'full' | 'deck' | 'platform' | 'core' | 'turret' | 'wreck';

export type BaseRenderOptions = BasePaintOptions & {
  /** 输出正方形画布边长（像素），默认 512 */
  pixelSize?: number;
  /** 绘制层：full 完整基地 / deck 底座 / platform 平台 / core 核心 / turret 炮塔 / wreck 残骸 */
  layer?: BaseRenderLayer;
};

/**
 * 渲染一张透明底基地贴图（浏览器环境），返回画布。
 * 画布中心平移与母版锚点 (128, 128) 对齐，可直接作为图集帧或运行时精灵。
 */
export function renderBaseCanvas(side: BaseSide, options: BaseRenderOptions = {}): HTMLCanvasElement {
  const { pixelSize = BASE_ART_TEXTURE_SIZE, layer = 'full', ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  const unit = pixelSize / BASE_ART_MASTER_SIZE;
  const base: BasePaintOptions = {
    ...paintOptions,
    centerX: BASE_ART_ANCHOR[0] * unit,
    centerY: BASE_ART_ANCHOR[1] * unit,
    scale: unit,
  };
  switch (layer) {
    case 'deck':
      paintBaseDeck(ctx, side, base);
      break;
    case 'platform':
      paintBasePlatform(ctx, side, base);
      break;
    case 'core':
      paintBaseCore(ctx, side, base);
      break;
    case 'turret':
      // 炮塔层作为可旋转精灵单独烘焙时默认不带投影（投影随旋转会偏转），需要时可显式开启
      paintBaseTurret(ctx, side, { ...base, shadow: paintOptions.shadow ?? false });
      break;
    case 'wreck':
      paintBaseDeck(ctx, side, { ...base, damageLevel: 4 });
      break;
    default:
      paintBase(ctx, side, base);
      break;
  }
  return canvas;
}
