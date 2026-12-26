/**
 * 加入战斗与复活程序化贴图层（Canvas 2D，序列帧 512 × 512 / 倒计时环与横幅独立画布）
 *
 * 与 spawnArtModel 的模型一一对应，沿用底盘 / 武器 / 基地同一套「精密沙盘」视觉语言：
 * 实色填充 + 深缝描边 + 内侧高光；只有辉光、余烬、扫描尾迹与光柱使用柔和渐变。
 *
 * 提供以下绘制 API：
 * - paintSpawnSequenceFrame / paintSpawnSequenceAt：加入战斗（deploy）与复活（respawn）8 帧序列帧，
 *   锚点 = 帧中心，+X 为 0° 方向；
 * - paintSpawnRing：阵亡倒计时环（progress 0–1 控制剩余时间弧）；缺省 progress = 静态满环信标；
 * - paintDeployBanner / paintRespawnBanner：顶部横幅（1024 × 320 坐标系，中心为原点）；
 * - renderSpawnSequenceFrameCanvas / renderSpawnSequenceAtlasCanvas：序列帧与 4×2 图集（烘焙 / 预览）；
 * - renderDeployBannerCanvas / renderRespawnBannerCanvas：横幅画布；
 * - renderRespawnRingCanvas：倒计时环画布。
 *
 * 只引用本目录 ./spawnArtModel，不触碰游戏逻辑、渲染层、音频或既有页面。
 */

import {
  DEPLOY_BANNER_ART,
  RESPAWN_BANNER_ART,
  RESPAWN_RING_ART,
  RESPAWN_RING_ANCHOR,
  RESPAWN_RING_SCALE,
  RESPAWN_RING_TEXTURE_SIZE,
  SPAWN_ART_ANCHOR,
  SPAWN_ART_ATLAS_HEIGHT,
  SPAWN_ART_ATLAS_WIDTH,
  SPAWN_ART_COLS,
  SPAWN_ART_FACTIONS,
  SPAWN_ART_FRAME_COUNT,
  SPAWN_ART_FRAME_SIZE,
  SPAWN_ART_MASTER_SIZE,
  SPAWN_ART_PALETTE,
  SPAWN_ART_ROWS,
  SPAWN_ART_SCALE,
  SPAWN_ART_SEED,
  SPAWN_BANNER_ANCHOR,
  SPAWN_BANNER_HEIGHT,
  SPAWN_BANNER_WIDTH,
  spawnBannerSpec,
  spawnFlowSpec,
  spawnSequenceFrameAt,
  type SpawnArtSide,
  type SpawnArtVec2,
  type SpawnBannerSpec,
  type SpawnFlowFrameSpec,
  type SpawnFlowKind,
} from './spawnArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const P = SPAWN_ART_PALETTE;

export const SPAWN_ART_TEXTURE_META = {
  frameSize: SPAWN_ART_FRAME_SIZE,
  masterSize: SPAWN_ART_MASTER_SIZE,
  anchor: { x: SPAWN_ART_ANCHOR[0], y: SPAWN_ART_ANCHOR[1] },
  scale: SPAWN_ART_SCALE,
  cols: SPAWN_ART_COLS,
  rows: SPAWN_ART_ROWS,
  frameCount: SPAWN_ART_FRAME_COUNT,
  atlasWidth: SPAWN_ART_ATLAS_WIDTH,
  atlasHeight: SPAWN_ART_ATLAS_HEIGHT,
  ring: {
    masterSize: RESPAWN_RING_ART.masterSize,
    pixels: RESPAWN_RING_TEXTURE_SIZE,
    scale: RESPAWN_RING_SCALE,
    anchor: { x: RESPAWN_RING_ANCHOR.x, y: RESPAWN_RING_ANCHOR.y },
  },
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
  return `rgba(${r}, ${g}, ${b}, ${clamp01(alpha).toFixed(3)})`;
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

function polygonPath(ctx: CanvasRenderingContext2D, pts: readonly SpawnArtVec2[]): void {
  ctx.beginPath();
  if (pts.length === 0) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function diamondPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry = rx): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径 */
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

function octagonPoints(radius: number, offsetDeg = 22.5): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let k = 0; k < 8; k += 1) {
    const a = (offsetDeg + k * 45) * DEG;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

function octagonPath(ctx: CanvasRenderingContext2D, radius: number, offsetDeg = 22.5): void {
  polygonPath(ctx, octagonPoints(radius, offsetDeg));
}

/* ───────────────────────── 序列帧绘制（512 坐标系，局部原点 = 帧中心） ───────────────────────── */

interface FlowTheme {
  readonly accent: string;
  readonly accentLight: string;
  readonly accentHot: string;
  readonly accentShade: string;
  readonly accentDeep: string;
}

function flowTheme(kind: SpawnFlowKind): FlowTheme {
  if (kind === 'deploy') {
    return {
      accent: P.gold,
      accentLight: P.goldLight,
      accentHot: P.goldHot,
      accentShade: P.goldShade,
      accentDeep: P.goldDeep,
    };
  }
  return {
    accent: P.emerald,
    accentLight: P.emeraldLight,
    accentHot: P.emeraldHot,
    accentShade: P.emeraldShade,
    accentDeep: P.emeraldDeep,
  };
}

/* ── 四角定位括号 ── */

function paintLockBrackets(
  ctx: CanvasRenderingContext2D,
  half: number,
  arm: number,
  alpha: number,
  accent: string,
  accentLight: string,
): void {
  if (alpha <= 0.004) return;
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      const x = sx * half;
      const y = sy * half;
      // 深缝底描边
      ctx.beginPath();
      ctx.moveTo(x, y - sy * arm);
      ctx.lineTo(x, y);
      ctx.lineTo(x - sx * arm, y);
      ctx.strokeStyle = rgba(P.seam, 0.88 * alpha);
      ctx.lineWidth = 12;
      ctx.stroke();
      // 阵营色主括号
      ctx.beginPath();
      ctx.moveTo(x, y - sy * arm);
      ctx.lineTo(x, y);
      ctx.lineTo(x - sx * arm, y);
      ctx.strokeStyle = rgba(accent, alpha);
      ctx.lineWidth = 6.4;
      ctx.stroke();
      // 内侧高光
      ctx.beginPath();
      ctx.moveTo(x, y - sy * (arm - 8));
      ctx.lineTo(x, y - sy * 8);
      ctx.moveTo(x - sx * (arm - 8), y);
      ctx.lineTo(x - sx * 8, y);
      ctx.strokeStyle = rgba(accentLight, 0.84 * alpha);
      ctx.lineWidth = 2;
      ctx.stroke();
      // 角点菱形节点
      diamondPath(ctx, x, y, 7.4, 7.4);
      ctx.fillStyle = rgba(accentLight, alpha);
      ctx.fill();
      ctx.strokeStyle = rgba(P.seam, 0.88 * alpha);
      ctx.lineWidth = 2.2;
      ctx.stroke();
      // 角点外伸短刻度
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + sx * 7, y + sy * 7);
      ctx.strokeStyle = rgba(accentLight, 0.55 * alpha);
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ── 扫描扇面（雷达扫掠：尾迹渐淡 + 前沿亮线 + 外弧刻度） ── */

function paintScanSweep(
  ctx: CanvasRenderingContext2D,
  alpha: number,
  rotation: number,
  accent: string,
  accentLight: string,
): void {
  if (alpha <= 0.004) return;
  const r0 = 54;
  const r1 = 186;
  const slices = 18;
  const sweep = 64 * DEG;
  ctx.save();
  for (let i = 0; i < slices; i += 1) {
    const t = i / (slices - 1);
    const a1 = rotation - sweep * (1 - t);
    const a0 = a1 - sweep / slices - 0.004;
    const a = alpha * 0.3 * t * t;
    ctx.beginPath();
    ctx.arc(0, 0, r1, a0, a1);
    ctx.arc(0, 0, r0, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = rgba(accent, a);
    ctx.fill();
  }
  // 前沿亮线
  ctx.beginPath();
  ctx.moveTo(Math.cos(rotation) * r0, Math.sin(rotation) * r0);
  ctx.lineTo(Math.cos(rotation) * r1, Math.sin(rotation) * r1);
  ctx.strokeStyle = rgba(accentLight, 0.92 * alpha);
  ctx.lineWidth = 3;
  ctx.stroke();
  // 前沿端点菱形
  const hx = Math.cos(rotation) * r1;
  const hy = Math.sin(rotation) * r1;
  diamondPath(ctx, hx, hy, 6.4, 6.4);
  ctx.fillStyle = rgba(P.highlight, 0.96 * alpha);
  ctx.fill();
  ctx.strokeStyle = rgba(P.seam, 0.82 * alpha);
  ctx.lineWidth = 2;
  ctx.stroke();
  // 外弧刻度
  for (let k = 0; k < 8; k += 1) {
    const a = rotation - (k / 8) * sweep;
    const rA = r1 + 6;
    const rB = r1 + (k === 0 ? 16 : 11);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rA, Math.sin(a) * rA);
    ctx.lineTo(Math.cos(a) * rB, Math.sin(a) * rB);
    ctx.strokeStyle = rgba(accentLight, alpha * (k === 0 ? 0.9 : 0.46));
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();
}

/* ── 空投光束（自上方落向部署点，向下收束；仅加入战斗） ── */

function paintDropBeam(
  ctx: CanvasRenderingContext2D,
  alpha: number,
  accent: string,
  accentLight: string,
  accentHot: string,
): void {
  if (alpha <= 0.004) return;
  const top = -206;
  const bottom = 28;
  ctx.save();
  // 主光束
  const grad = ctx.createLinearGradient(0, top, 0, bottom);
  grad.addColorStop(0, rgba(accentLight, 0));
  grad.addColorStop(0.42, rgba(accentLight, 0.34 * alpha));
  grad.addColorStop(0.82, rgba(accentHot, 0.76 * alpha));
  grad.addColorStop(1, rgba(accentHot, 0));
  polygonPath(ctx, [
    [-30, top],
    [30, top],
    [13, bottom],
    [-13, bottom],
  ]);
  ctx.fillStyle = grad;
  ctx.fill();
  // 白热芯线
  const coreGrad = ctx.createLinearGradient(0, top, 0, bottom);
  coreGrad.addColorStop(0, rgba(P.highlight, 0));
  coreGrad.addColorStop(0.55, rgba(P.highlight, 0.62 * alpha));
  coreGrad.addColorStop(1, rgba(P.highlight, 0.08 * alpha));
  polygonPath(ctx, [
    [-6, top],
    [6, top],
    [3, bottom - 16],
    [-3, bottom - 16],
  ]);
  ctx.fillStyle = coreGrad;
  ctx.fill();
  // 两侧伴束
  for (const dir of [-1, 1] as const) {
    const laneGrad = ctx.createLinearGradient(0, top + 26, 0, -20);
    laneGrad.addColorStop(0, rgba(accent, 0));
    laneGrad.addColorStop(0.6, rgba(accentLight, 0.4 * alpha));
    laneGrad.addColorStop(1, rgba(accent, 0));
    polygonPath(ctx, [
      [dir * 48, top + 26],
      [dir * 72, top + 26],
      [dir * 92, -20],
      [dir * 76, -20],
    ]);
    ctx.fillStyle = laneGrad;
    ctx.fill();
  }
  // 下落的能量条
  for (let k = 0; k < 3; k += 1) {
    const y = top + 34 + ((k * 58) % 174);
    const w = 9 + k * 2.4;
    ctx.fillStyle = rgba(accentHot, 0.72 * alpha);
    ctx.fillRect(-w / 2, y, w, 16 - k * 2);
  }
  ctx.restore();
}

/* ── 八段护盾晶格 ── */

function paintShieldLattice(
  ctx: CanvasRenderingContext2D,
  radius: number,
  alpha: number,
  accent: string,
  accentLight: string,
  accentHot: string,
): void {
  if (radius <= 6 || alpha <= 0.004) return;
  ctx.save();
  ctx.lineJoin = 'miter';
  // 内侧薄雾
  octagonPath(ctx, radius);
  const g = ctx.createRadialGradient(0, 0, radius * 0.48, 0, 0, radius);
  g.addColorStop(0, rgba(accent, 0));
  g.addColorStop(0.76, rgba(accent, 0.07 * alpha));
  g.addColorStop(1, rgba(accent, 0.2 * alpha));
  ctx.fillStyle = g;
  ctx.fill();
  // 外沿八边形：深缝 + 主色 + 内侧高光
  octagonPath(ctx, radius);
  ctx.strokeStyle = rgba(P.seam, 0.88 * alpha);
  ctx.lineWidth = 11;
  ctx.stroke();
  octagonPath(ctx, radius);
  ctx.strokeStyle = rgba(accent, 0.92 * alpha);
  ctx.lineWidth = 5.4;
  ctx.stroke();
  octagonPath(ctx, radius - 7);
  ctx.strokeStyle = rgba(accentLight, 0.68 * alpha);
  ctx.lineWidth = 2;
  ctx.stroke();
  // 内环
  octagonPath(ctx, radius * 0.76);
  ctx.strokeStyle = rgba(accentLight, 0.42 * alpha);
  ctx.lineWidth = 2;
  ctx.stroke();
  // 顶点节点 + 辐条
  const pts = octagonPoints(radius);
  for (let k = 0; k < 8; k += 1) {
    const [px, py] = pts[k];
    const ix = px * 0.76;
    const iy = py * 0.76;
    ctx.beginPath();
    ctx.moveTo(ix, iy);
    ctx.lineTo(px * 0.93, py * 0.93);
    ctx.strokeStyle = rgba(accent, 0.62 * alpha);
    ctx.lineWidth = 4.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ix, iy);
    ctx.lineTo(px * 0.93, py * 0.93);
    ctx.strokeStyle = rgba(accentHot, 0.78 * alpha);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    diamondPath(ctx, px, py, 7.4, 7.4);
    ctx.fillStyle = rgba(accentHot, alpha);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.86 * alpha);
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  ctx.restore();
}

/* ── 四段 / 八段主环 ── */

function paintFlowRing(
  ctx: CanvasRenderingContext2D,
  spec: SpawnFlowFrameSpec,
  rotation: number,
  accent: string,
  accentLight: string,
  accentHot: string,
): void {
  const radius = spec.ringRadius;
  const alpha = spec.ringAlpha;
  if (radius <= 1 || alpha <= 0.004) return;
  const width = spec.ringSegments >= 8 ? 6.2 : 10;
  const segments = Math.max(1, Math.round(spec.ringSegments));
  const span = (segments >= 8 ? 30 : 62) * DEG;
  const step = TAU / segments;
  ctx.save();
  ctx.lineCap = 'round';
  for (let k = 0; k < segments; k += 1) {
    const center = rotation + k * step;
    const a0 = center - span / 2;
    const a1 = center + span / 2;
    // 深缝底描边
    ctx.beginPath();
    ctx.arc(0, 0, radius, a0, a1);
    ctx.strokeStyle = rgba(P.seam, 0.86 * alpha);
    ctx.lineWidth = width + 6.5;
    ctx.stroke();
    // 阵营色主弧
    ctx.beginPath();
    ctx.arc(0, 0, radius, a0, a1);
    ctx.strokeStyle = rgba(accent, alpha);
    ctx.lineWidth = width;
    ctx.stroke();
    // 内侧高光弧
    ctx.beginPath();
    ctx.arc(0, 0, radius - width * 0.2, a0 + 0.02, a1 - 0.02);
    ctx.strokeStyle = rgba(accentLight, 0.76 * alpha);
    ctx.lineWidth = Math.max(1.4, width * 0.26);
    ctx.stroke();
    // 两端菱形节点
    const rx = width * 0.56;
    for (const ang of [a0, a1]) {
      const px = Math.cos(ang) * radius;
      const py = Math.sin(ang) * radius;
      diamondPath(ctx, px, py, rx, rx);
      ctx.fillStyle = rgba(accentHot, 0.96 * alpha);
      ctx.fill();
      ctx.strokeStyle = rgba(P.seam, 0.86 * alpha);
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ── 聚合装甲模块（8 个固定槽位，按 plateCount 逐个显形） ── */

interface PlateDef {
  readonly tone: 'ceramic' | 'mechanical' | 'structure';
  readonly w: number;
  readonly h: number;
  readonly cut: number;
}

const PLATE_DEFS: readonly PlateDef[] = [
  { tone: 'ceramic', w: 58, h: 40, cut: 9 },
  { tone: 'mechanical', w: 64, h: 36, cut: 8 },
  { tone: 'ceramic', w: 50, h: 44, cut: 10 },
  { tone: 'structure', w: 60, h: 38, cut: 9 },
  { tone: 'mechanical', w: 56, h: 42, cut: 10 },
  { tone: 'ceramic', w: 62, h: 36, cut: 8 },
  { tone: 'structure', w: 54, h: 40, cut: 9 },
  { tone: 'mechanical', w: 60, h: 44, cut: 10 },
];

function paintFlowPlates(
  ctx: CanvasRenderingContext2D,
  kind: SpawnFlowKind,
  spec: SpawnFlowFrameSpec,
  accent: string,
  accentLight: string,
): void {
  const count = Math.min(spec.plateCount, PLATE_DEFS.length);
  const alpha = spec.plateAlpha;
  const orbit = spec.plateOrbit;
  if (count <= 0 || alpha <= 0.004 || orbit <= 0) return;
  const basePhase = (kind === 'deploy' ? -Math.PI / 2 : -Math.PI / 2 + 22.5) + spec.index * 0.14;
  const pinch = 1 + Math.max(0, 1 - orbit / 170) * 0.14;
  for (let k = 0; k < count; k += 1) {
    const def = PLATE_DEFS[k];
    const a = basePhase + (k / PLATE_DEFS.length) * TAU;
    const orbitK = orbit * (1 + ((k % 3) - 1) * 0.04);
    const px = Math.cos(a) * orbitK;
    const py = Math.sin(a) * orbitK;
    const spin = (k % 2 === 0 ? 1 : -1) * (spec.index * 0.05);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a + Math.PI / 2 + spin);
    ctx.scale(pinch, pinch);
    ctx.lineJoin = 'miter';
    // 板体
    chamferBoxPath(ctx, 0, 0, def.w / 2, def.h / 2, def.cut);
    const g = ctx.createLinearGradient(0, -def.h / 2, 0, def.h / 2);
    if (def.tone === 'ceramic') {
      g.addColorStop(0, '#E7EEF8');
      g.addColorStop(0.5, P.ceramic);
      g.addColorStop(1, P.ceramicShade);
    } else if (def.tone === 'mechanical') {
      g.addColorStop(0, P.mechanicalLight);
      g.addColorStop(0.55, P.mechanicalHi);
      g.addColorStop(1, P.mechanical);
    } else {
      g.addColorStop(0, P.mechanicalHi);
      g.addColorStop(0.6, P.mechanical);
      g.addColorStop(1, P.structure);
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.92 * alpha);
    ctx.lineWidth = 5;
    ctx.stroke();
    // 上缘高光
    ctx.beginPath();
    ctx.moveTo(-def.w / 2 + def.cut + 3, -def.h / 2 + 4.5);
    ctx.lineTo(def.w / 2 - def.cut - 3, -def.h / 2 + 4.5);
    ctx.strokeStyle = rgba(P.highlight, (def.tone === 'structure' ? 0.26 : 0.55) * alpha);
    ctx.lineWidth = 1.8;
    ctx.stroke();
    // 端部识别条
    const stripeColor = def.tone === 'ceramic' ? accent : accentLight;
    const sw = 8.5;
    const sx0 = def.w / 2 - def.cut - sw - 2;
    const sy0 = -def.h / 2 + 7;
    const sh = def.h - 14;
    ctx.fillStyle = rgba(stripeColor, 0.94 * alpha);
    ctx.fillRect(sx0, sy0, sw, sh);
    ctx.strokeStyle = rgba(P.seam, 0.85 * alpha);
    ctx.lineWidth = 2;
    ctx.strokeRect(sx0, sy0, sw, sh);
    // 铆钉
    ctx.fillStyle = rgba(P.seam, 0.86 * alpha);
    circlePath(ctx, -def.w / 2 + def.cut + 6, def.h / 2 - 8.5, 2.2);
    ctx.fill();
    ctx.restore();
  }
}

/* ── 余烬 / 星火 ── */

function paintFlowEmbers(
  ctx: CanvasRenderingContext2D,
  spec: SpawnFlowFrameSpec,
  inward: boolean,
  accentLight: string,
  accentHot: string,
): void {
  const count = spec.emberCount;
  const radius = spec.emberRadius;
  const alpha = spec.emberAlpha;
  if (count <= 0 || alpha <= 0.004 || radius <= 1) return;
  const rng = mulberry32((SPAWN_ART_SEED ^ Math.imul(spec.index + 3, 7919)) >>> 0);
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * TAU + (rng() - 0.5) * 0.46;
    const d = radius * (0.6 + rng() * 0.4);
    const len = 8 + rng() * 10;
    const size = 3 + rng() * 2.6;
    const px = Math.cos(a) * d;
    const py = Math.sin(a) * d;
    const dirX = Math.cos(a) * (inward ? 1 : -1);
    const dirY = Math.sin(a) * (inward ? 1 : -1);
    // 尾迹
    const tail = ctx.createLinearGradient(px, py, px + dirX * len, py + dirY * len);
    tail.addColorStop(0, rgba(accentHot, 0.85 * alpha));
    tail.addColorStop(1, rgba(accentLight, 0));
    ctx.strokeStyle = tail;
    ctx.lineWidth = size * 0.62;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + dirX * len, py + dirY * len);
    ctx.stroke();
    // 余烬菱形
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a + Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.25);
    ctx.lineTo(size, 0);
    ctx.lineTo(0, size * 1.25);
    ctx.lineTo(-size, 0);
    ctx.closePath();
    ctx.fillStyle = rgba(P.highlight, 0.94 * alpha);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.62 * alpha);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/* ── 中心核心 + 闪爆星芒 ── */

function paintCoreBurst(
  ctx: CanvasRenderingContext2D,
  spec: SpawnFlowFrameSpec,
  accent: string,
  accentLight: string,
  accentHot: string,
): void {
  const coreR = spec.coreRadius;
  const coreA = spec.coreAlpha;
  const flash = clamp01(spec.flash);
  if (coreR <= 0.5 || coreA <= 0.004) return;

  // 柔光（加色）
  const glowR = Math.max(coreR * 2.4, 40 + flash * 150);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const a = Math.max(coreA, flash);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, glowR);
  glow.addColorStop(0, rgba(P.coreHot, 0.92 * a));
  glow.addColorStop(0.2, rgba(accentHot, 0.72 * a));
  glow.addColorStop(0.48, rgba(accentLight, 0.34 * a));
  glow.addColorStop(0.78, rgba(accent, 0.14 * a * (0.5 + 0.5 * flash)));
  glow.addColorStop(1, rgba(accent, 0));
  ctx.fillStyle = glow;
  circlePath(ctx, 0, 0, glowR);
  ctx.fill();
  ctx.restore();

  // 八尖星芒（闪光较强时显形）
  if (flash > 0.12) {
    const spikes = 8;
    const outer = coreR * (1.5 + flash * 0.95);
    const inner = coreR * 0.62;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < spikes * 2; i += 1) {
      const ang = (i / (spikes * 2)) * TAU + Math.PI / 8;
      const r = i % 2 === 0 ? outer : inner;
      pts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
    }
    polygonPath(ctx, pts);
    ctx.fillStyle = rgba(accentHot, (0.32 + 0.62 * flash) * coreA);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.58 * coreA);
    ctx.lineWidth = 2.4;
    ctx.lineJoin = 'miter';
    ctx.stroke();
  }

  // 四向长星芒（斜 45°）
  const arm = coreR * 2.55;
  const armW = Math.max(2.6, coreR * 0.2);
  for (let k = 0; k < 4; k += 1) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 2 + Math.PI / 4);
    ctx.beginPath();
    ctx.moveTo(arm, 0);
    ctx.lineTo(0, -armW);
    ctx.lineTo(-arm * 0.34, 0);
    ctx.lineTo(0, armW);
    ctx.closePath();
    ctx.fillStyle = rgba(accentHot, 0.92 * coreA);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.6 * coreA);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
  // 水平 / 垂直细长镜面星芒
  const lens = arm * 1.16;
  const lensW = Math.max(2, coreR * 0.13);
  for (let k = 0; k < 2; k += 1) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(lens, 0);
    ctx.lineTo(0, -lensW);
    ctx.lineTo(-lens, 0);
    ctx.lineTo(0, lensW);
    ctx.closePath();
    ctx.fillStyle = rgba(P.highlight, 0.88 * coreA);
    ctx.fill();
    ctx.restore();
  }

  // 白热核心
  circlePath(ctx, 0, 0, coreR * 0.52);
  ctx.fillStyle = rgba(P.coreHot, 0.97 * coreA);
  ctx.fill();
  ctx.strokeStyle = rgba(accentHot, 0.9 * coreA);
  ctx.lineWidth = Math.max(2, coreR * 0.1);
  ctx.stroke();
  circlePath(ctx, 0, 0, coreR * 0.24);
  ctx.fillStyle = rgba(P.coreHot, coreA);
  ctx.fill();
}

function paintFlowFrameLocal(
  ctx: CanvasRenderingContext2D,
  kind: SpawnFlowKind,
  side: SpawnArtSide,
  spec: SpawnFlowFrameSpec,
): void {
  const F = SPAWN_ART_FACTIONS[side];
  const T = flowTheme(kind);
  const seq = spawnFlowSpec(kind);
  const rotation = spec.index * 0.085 + (kind === 'deploy' ? 0.25 : 0.6);
  const inward = spec.index < seq.flashIndex;

  // 1) 地面底光
  {
    const a = Math.max(spec.coreAlpha, spec.flash);
    if (a > 0.02) {
      ctx.save();
      const g = ctx.createRadialGradient(0, 0, 8, 0, 0, 178);
      g.addColorStop(0, rgba(T.accent, 0.2 * a));
      g.addColorStop(0.55, rgba(F.accent, 0.08 * a));
      g.addColorStop(1, rgba(F.accent, 0));
      ctx.fillStyle = g;
      circlePath(ctx, 0, 0, 178);
      ctx.fill();
      ctx.restore();
    }
  }

  // 2) 扫描扇面
  if (spec.scanAlpha > 0.004) {
    paintScanSweep(ctx, spec.scanAlpha, rotation + 0.5, F.accent, F.accentLight);
  }

  // 3) 空投光束（仅加入战斗）
  if (kind === 'deploy' && spec.beamAlpha > 0.004) {
    paintDropBeam(ctx, spec.beamAlpha, T.accent, T.accentLight, T.accentHot);
  }

  // 4) 四角定位括号
  paintLockBrackets(ctx, 146, 34, spec.bracketAlpha, F.accent, F.accentLight);

  // 5) 八段护盾晶格
  paintShieldLattice(ctx, spec.shieldRadius, spec.shieldAlpha, F.accent, T.accentLight, T.accentHot);

  // 6) 聚合装甲模块
  paintFlowPlates(ctx, kind, spec, T.accent, T.accentLight);

  // 7) 主环
  paintFlowRing(ctx, spec, rotation, F.accent, T.accentLight, T.accentHot);

  // 8) 余烬 / 星火
  paintFlowEmbers(ctx, spec, inward, T.accentLight, T.accentHot);

  // 9) 中心核心 + 闪爆星芒
  paintCoreBurst(ctx, spec, T.accent, T.accentLight, T.accentHot);
}

/* ───────────────────────── 对外绘制 API：序列帧 ───────────────────────── */

export interface SpawnPaintOptions {
  /** 绘制中心（目标像素坐标；缺省 = 锚点 256 × scale） */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 512 帧像素（即整帧 512 px） */
  scale?: number;
  rotation?: number;
  /** 整体不透明度倍率 0–1（默认 1） */
  alpha?: number;
}

function resolveCenter(options: SpawnPaintOptions, scale: number): { cx: number; cy: number } {
  return {
    cx: options.centerX ?? SPAWN_ART_ANCHOR[0] * scale,
    cy: options.centerY ?? SPAWN_ART_ANCHOR[1] * scale,
  };
}

/** 绘制一帧加入战斗 / 复活序列帧（anchor = 帧中心，+X 为 0° 方向） */
export function paintSpawnSequenceFrame(
  ctx: CanvasRenderingContext2D,
  kind: SpawnFlowKind,
  side: SpawnArtSide,
  frameIndex: number,
  options: SpawnPaintOptions = {},
): void {
  const alpha = clamp01(options.alpha ?? 1);
  if (alpha <= 0.002) return;
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveCenter(options, scale);
  const spec = spawnFlowSpec(kind);
  const i = Math.max(0, Math.min(spec.frameCount - 1, Math.round(Number.isFinite(frameIndex) ? frameIndex : 0)));
  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  paintFlowFrameLocal(ctx, kind, side, spec.frames[i]);
  ctx.restore();
}

/** 按时间（秒）自动选择帧绘制序列帧（运行时接入用；越界自动夹紧到首 / 末帧） */
export function paintSpawnSequenceAt(
  ctx: CanvasRenderingContext2D,
  kind: SpawnFlowKind,
  side: SpawnArtSide,
  timeSeconds: number,
  options: SpawnPaintOptions = {},
): void {
  paintSpawnSequenceFrame(ctx, kind, side, spawnSequenceFrameAt(kind, timeSeconds), options);
}

/** 绘制加入战斗序列帧（便捷入口） */
export function paintDeploySequenceFrame(
  ctx: CanvasRenderingContext2D,
  side: SpawnArtSide,
  frameIndex: number,
  options: SpawnPaintOptions = {},
): void {
  paintSpawnSequenceFrame(ctx, 'deploy', side, frameIndex, options);
}

/** 绘制复活序列帧（便捷入口） */
export function paintRespawnSequenceFrame(
  ctx: CanvasRenderingContext2D,
  side: SpawnArtSide,
  frameIndex: number,
  options: SpawnPaintOptions = {},
): void {
  paintSpawnSequenceFrame(ctx, 'respawn', side, frameIndex, options);
}

/* ───────────────────────── 对外绘制 API：复活倒计时环 ───────────────────────── */

export interface SpawnRingPaintOptions extends SpawnPaintOptions {
  /**
   * 0–1：复活倒计时剩余比例（1 = 刚阵亡满环，0 = 即将复活空环）。
   * 缺省 = 静态满环信标（只画四段外环，不画倒计时轨道）。
   */
  progress?: number;
  /** 刻度 / 内虚线环的缓慢旋转相位（rad，默认 0） */
  phase?: number;
}

function polar(radius: number, angle: number): [number, number] {
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

/** 绘制复活倒计时环（外轨 + 剩余时间进度弧 + 24 刻度 + 四向节点 + 内虚线环 + 菱形核心） */
export function paintSpawnRing(
  ctx: CanvasRenderingContext2D,
  side: SpawnArtSide,
  options: SpawnRingPaintOptions = {},
): void {
  const alpha = clamp01(options.alpha ?? 1);
  if (alpha <= 0.002) return;
  const F = SPAWN_ART_FACTIONS[side];
  const R = RESPAWN_RING_ART;
  const scale = options.scale ?? 1;
  const { cx, cy } = resolveCenter(options, scale);
  const rawProgress = options.progress;
  const hasProgress = typeof rawProgress === 'number' && Number.isFinite(rawProgress);
  const progress = hasProgress && rawProgress !== undefined ? clamp01(rawProgress) : 1;
  const phase = options.phase ?? 0;

  ctx.save();
  ctx.translate(cx, cy);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';

  // 0) 柔和底光
  {
    const glow = ctx.createRadialGradient(0, 0, R.outerRadius * 0.46, 0, 0, R.outerRadius + 10);
    glow.addColorStop(0, rgba(F.accent, 0));
    glow.addColorStop(0.84, rgba(F.accent, 0.07));
    glow.addColorStop(1, rgba(F.accent, 0));
    ctx.fillStyle = glow;
    circlePath(ctx, 0, 0, R.outerRadius + 10);
    ctx.fill();
  }

  // 1) 内虚线环（深缝底 + 阵营色虚线）
  ctx.save();
  ctx.rotate(phase * 0.6);
  ctx.setLineDash([10, 9]);
  circlePath(ctx, 0, 0, R.innerRingRadius);
  ctx.strokeStyle = rgba(P.seam, 0.5);
  ctx.lineWidth = 5.4;
  ctx.stroke();
  circlePath(ctx, 0, 0, R.innerRingRadius);
  ctx.strokeStyle = rgba(F.accent, 0.82);
  ctx.lineWidth = 2.8;
  ctx.stroke();
  ctx.restore();
  ctx.setLineDash([]);

  // 2) 24 刻度（每 6 格加长；深缝底 + 亮色刻度）
  for (let k = 0; k < R.tickCount; k += 1) {
    const a = (k / R.tickCount) * TAU + phase * 0.35;
    const long = k % 6 === 0;
    const rIn = long ? R.tickInner - 12 : R.tickInner;
    const rOut = long ? R.tickOuter + 4 : R.tickOuter;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    ctx.strokeStyle = rgba(P.seam, 0.62);
    ctx.lineWidth = long ? 6 : 4.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    ctx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
    ctx.strokeStyle = rgba(long ? P.highlight : F.accentLight, long ? 0.92 : 0.78);
    ctx.lineWidth = long ? 3 : 2;
    ctx.stroke();
  }

  // 3) 四面向心箭头（对角方向）
  const chevronInner = 92;
  const chevronOuter = 136;
  const halfWidth = 20;
  for (let k = 0; k < 4; k += 1) {
    const a = (45 + k * 90) * DEG + phase * 0.35;
    const da = halfWidth / chevronOuter;
    const [tipX, tipY] = polar(chevronInner, a);
    const [p1x, p1y] = polar(chevronOuter, a - da);
    const [p2x, p2y] = polar(chevronOuter, a + da);
    ctx.save();
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    // 深缝底
    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(p2x, p2y);
    ctx.strokeStyle = rgba(P.seam, 0.86);
    ctx.lineWidth = 12;
    ctx.stroke();
    // 阵营色主箭
    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(p2x, p2y);
    ctx.strokeStyle = rgba(F.accent, 0.92);
    ctx.lineWidth = 6.4;
    ctx.stroke();
    // 高光
    ctx.beginPath();
    ctx.moveTo(p1x, p1y);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(p2x, p2y);
    ctx.strokeStyle = rgba(F.accentLight, 0.72);
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  // 4) 中心十字短刻度 + 菱形核心
  for (let k = 0; k < 4; k += 1) {
    const a = (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 46, Math.sin(a) * 46);
    ctx.lineTo(Math.cos(a) * 62, Math.sin(a) * 62);
    ctx.strokeStyle = rgba(P.seam, 0.62);
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 46, Math.sin(a) * 46);
    ctx.lineTo(Math.cos(a) * 62, Math.sin(a) * 62);
    ctx.strokeStyle = rgba(F.accentLight, 0.9);
    ctx.lineWidth = 2.8;
    ctx.stroke();
  }
  diamondPath(ctx, 0, 0, R.coreDiamondRadius, R.coreDiamondRadius);
  ctx.strokeStyle = rgba(P.seam, 0.88);
  ctx.lineWidth = 9;
  ctx.stroke();
  diamondPath(ctx, 0, 0, R.coreDiamondRadius, R.coreDiamondRadius);
  ctx.strokeStyle = rgba(F.accent, 0.95);
  ctx.lineWidth = 3.6;
  ctx.stroke();
  diamondPath(ctx, 0, 0, R.coreDiamondRadius * 0.56, R.coreDiamondRadius * 0.56);
  ctx.fillStyle = rgba(F.accent, 0.2);
  ctx.fill();
  diamondPath(ctx, 0, 0, R.coreInnerRadius, R.coreInnerRadius);
  ctx.fillStyle = rgba(F.accentLight, 0.95);
  ctx.fill();
  ctx.strokeStyle = rgba(P.seam, 0.86);
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // 5) 外环：静态满环（四段）或倒计时轨道 + 剩余时间弧
  if (!hasProgress) {
    const step = TAU / 4;
    const span = 62 * DEG;
    for (let k = 0; k < 4; k += 1) {
      const center = -Math.PI / 2 + k * step + phase;
      const a0 = center - span / 2;
      const a1 = center + span / 2;
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius, a0, a1);
      ctx.strokeStyle = rgba(P.seam, 0.88);
      ctx.lineWidth = R.ringWidth + 7;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius, a0, a1);
      ctx.strokeStyle = rgba(F.accent, 0.96);
      ctx.lineWidth = R.ringWidth;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius - R.ringWidth * 0.2, a0 + 0.02, a1 - 0.02);
      ctx.strokeStyle = rgba(F.accentLight, 0.8);
      ctx.lineWidth = 3;
      ctx.stroke();
      for (const ang of [a0, a1]) {
        const px = Math.cos(ang) * R.outerRadius;
        const py = Math.sin(ang) * R.outerRadius;
        diamondPath(ctx, px, py, 7, 7);
        ctx.fillStyle = rgba(P.highlight, 0.96);
        ctx.fill();
        ctx.strokeStyle = rgba(P.seam, 0.88);
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }
  } else {
    // 暗轨
    circlePath(ctx, 0, 0, R.outerRadius);
    ctx.strokeStyle = rgba(P.seam, 0.88);
    ctx.lineWidth = R.ringWidth + 7;
    ctx.stroke();
    circlePath(ctx, 0, 0, R.outerRadius);
    ctx.strokeStyle = rgba(P.mechanicalHi, 0.92);
    ctx.lineWidth = R.ringWidth;
    ctx.stroke();
    circlePath(ctx, 0, 0, R.outerRadius - R.ringWidth * 0.2);
    ctx.strokeStyle = rgba(P.mechanicalLight, 0.5);
    ctx.lineWidth = 2;
    ctx.stroke();

    // 剩余时间亮弧（自 12 点方向顺时针）
    const start = -Math.PI / 2;
    if (progress > 0.004) {
      const end = start + progress * TAU;
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius, start, end);
      ctx.strokeStyle = rgba(P.seam, 0.9);
      ctx.lineWidth = R.ringWidth + 6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius, start, end);
      ctx.strokeStyle = rgba(F.accent, 0.98);
      ctx.lineWidth = R.ringWidth;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R.outerRadius - R.ringWidth * 0.2, start, end);
      ctx.strokeStyle = rgba(F.accentLight, 0.86);
      ctx.lineWidth = 3;
      ctx.stroke();
      // 弧头菱形指示
      const hx = Math.cos(end) * R.outerRadius;
      const hy = Math.sin(end) * R.outerRadius;
      diamondPath(ctx, hx, hy, 9.4, 9.4);
      ctx.fillStyle = rgba(P.highlight, 0.98);
      ctx.fill();
      ctx.strokeStyle = rgba(P.seam, 0.9);
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    // 起点菱形（12 点）
    diamondPath(ctx, 0, -R.outerRadius, 8, 8);
    ctx.fillStyle = rgba(F.accentLight, 0.96);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.88);
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  ctx.restore();
}

/* ───────────────────────── 对外绘制 API：横幅（1024 × 320 坐标系） ───────────────────────── */

export interface SpawnBannerPaintOptions {
  /** 横幅中心像素 X；缺省 512 */
  centerX?: number;
  centerY?: number;
  /** 缩放：1 = 1024 × 320 贴图尺寸 */
  scale?: number;
  alpha?: number;
  /** 金属高光倍率 0–1（默认 1） */
  shine?: number;
}

interface BannerTheme {
  readonly main: string;
  readonly light: string;
  readonly hot: string;
  readonly shade: string;
  readonly deep: string;
  readonly panelTop: string;
  readonly panelMid: string;
  readonly panelBot: string;
}

const BANNER_THEMES: Readonly<Record<'gold' | 'emerald', BannerTheme>> = {
  gold: {
    main: P.gold,
    light: P.goldLight,
    hot: P.goldHot,
    shade: P.goldShade,
    deep: P.goldDeep,
    panelTop: '#152C4D',
    panelMid: '#0C1C34',
    panelBot: '#071120',
  },
  emerald: {
    main: P.emerald,
    light: P.emeraldLight,
    hot: P.emeraldHot,
    shade: P.emeraldShade,
    deep: P.emeraldDeep,
    panelTop: '#0F2C3F',
    panelMid: '#0A1E2D',
    panelBot: '#06111D',
  },
};

function spacedWidth(ctx: CanvasRenderingContext2D, text: string, tracking: number): number {
  const chars = Array.from(text);
  let w = 0;
  for (let i = 0; i < chars.length; i += 1) {
    w += ctx.measureText(chars[i]).width;
    if (i < chars.length - 1) w += tracking;
  }
  return w;
}

function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tracking: number,
  mode: 'fill' | 'stroke',
): void {
  const chars = Array.from(text);
  const total = spacedWidth(ctx, text, tracking);
  let cursor = x - total / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const ch of chars) {
    if (mode === 'fill') ctx.fillText(ch, cursor, y);
    else ctx.strokeText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
}

/** 顶部徽章：加入战斗（部署准星 + 菱形核心） */
function paintDeployEmblem(ctx: CanvasRenderingContext2D, T: BannerTheme, shine: number): void {
  // 四向准星刻度
  for (let k = 0; k < 4; k += 1) {
    ctx.save();
    ctx.rotate((k * Math.PI) / 2);
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.lineTo(0, -18);
    ctx.strokeStyle = rgba(P.seam, 0.86);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.lineTo(0, -18);
    ctx.strokeStyle = rgba(T.light, 0.96);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  }
  // 中央菱形
  diamondPath(ctx, 0, 0, 8.4, 10.4);
  const g = ctx.createLinearGradient(0, -10, 0, 10);
  g.addColorStop(0, T.hot);
  g.addColorStop(0.45, T.light);
  g.addColorStop(1, T.main);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2.4;
  ctx.stroke();
  circlePath(ctx, -1.8, -2.2, 1.9);
  ctx.fillStyle = rgba(P.fireWhite, 0.92 * shine);
  ctx.fill();
}

/** 顶部徽章：复活（翡翠菱形核心 + 两道环形回生箭头） */
function paintRespawnEmblem(ctx: CanvasRenderingContext2D, T: BannerTheme, shine: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  const r = 15;
  for (const k of [0, 1] as const) {
    const start = -0.35 * Math.PI + k * Math.PI;
    const end = start + 0.72 * Math.PI;
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.strokeStyle = rgba(P.seam, 0.86);
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r, start, end);
    ctx.strokeStyle = rgba(T.light, 0.96);
    ctx.lineWidth = 2.6;
    ctx.stroke();
    // 弧端箭头
    ctx.save();
    ctx.translate(Math.cos(end) * r, Math.sin(end) * r);
    ctx.rotate(end + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(5.2, 0);
    ctx.lineTo(-2.6, -3.8);
    ctx.lineTo(-2.6, 3.8);
    ctx.closePath();
    ctx.fillStyle = rgba(T.hot, 0.96);
    ctx.fill();
    ctx.strokeStyle = rgba(P.seam, 0.86);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
  // 中央菱形核心
  diamondPath(ctx, 0, 0, 7.2, 9.2);
  const g = ctx.createLinearGradient(0, -9, 0, 9);
  g.addColorStop(0, T.hot);
  g.addColorStop(0.45, T.light);
  g.addColorStop(1, T.main);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  circlePath(ctx, -1.6, -2, 1.7);
  ctx.fillStyle = rgba(P.fireWhite, 0.92 * shine);
  ctx.fill();
}

function paintSpawnBannerInternal(
  ctx: CanvasRenderingContext2D,
  spec: SpawnBannerSpec,
  options: SpawnBannerPaintOptions = {},
): void {
  const scale = options.scale ?? 1;
  const cx = options.centerX ?? SPAWN_BANNER_ANCHOR.x * scale;
  const cy = options.centerY ?? SPAWN_BANNER_ANCHOR.y * scale;
  const alpha = clamp01(options.alpha ?? 1);
  const shine = clamp01(options.shine ?? 1);
  if (alpha <= 0) return;
  const T = BANNER_THEMES[spec.accentKey];

  const plateHalfW = spec.plateHalfWidth;
  const plateHalfH = spec.plateHalfHeight;
  const plateCut = spec.plateCut;
  const tailReach = spec.tailReach;
  const tailHalfH = spec.tailHalfHeight;
  const tailNotch = spec.tailNotch;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 5;
  // 顶部徽章向上探出：整体下移 12 px 保持视觉居中
  ctx.translate(0, 12);

  // 1. 左右燕尾绶带
  for (const dir of [1, -1] as const) {
    ctx.save();
    ctx.scale(dir, 1);
    const tail: Array<[number, number]> = [
      [-plateHalfW + 14, -tailHalfH],
      [-tailReach, -tailHalfH],
      [-tailReach + tailNotch, 0],
      [-tailReach, tailHalfH],
      [-plateHalfW + 14, tailHalfH],
    ];
    // 投影
    ctx.save();
    ctx.translate(0, 6);
    polygonPath(ctx, tail);
    ctx.fillStyle = rgba(P.seam, 0.5);
    ctx.fill();
    ctx.restore();
    // 绶带主体渐变
    const tailGrad = ctx.createLinearGradient(0, -tailHalfH, 0, tailHalfH);
    tailGrad.addColorStop(0, T.light);
    tailGrad.addColorStop(0.28, T.main);
    tailGrad.addColorStop(0.72, T.main);
    tailGrad.addColorStop(1, T.shade);
    polygonPath(ctx, tail);
    ctx.fillStyle = tailGrad;
    ctx.fill();

    // 绶带内部装饰（裁切在尾带内）
    ctx.save();
    polygonPath(ctx, tail);
    ctx.clip();
    // 上缘高光 / 下缘暗边
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, -tailHalfH + 7);
    ctx.lineTo(-tailReach + 6, -tailHalfH + 7);
    ctx.strokeStyle = rgba(T.hot, 0.78 * shine);
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, tailHalfH - 8);
    ctx.lineTo(-tailReach + 6, tailHalfH - 8);
    ctx.strokeStyle = rgba(T.deep, 0.6);
    ctx.lineWidth = 4;
    ctx.stroke();
    // 三道深蓝前指 V 纹
    for (const [x0, x1, width, a] of [
      [-440, -412, 8.5, 0.92],
      [-408, -380, 7, 0.82],
      [-376, -348, 5.6, 0.68],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x0, -48);
      ctx.lineTo(x1, 0);
      ctx.lineTo(x0, 48);
      ctx.strokeStyle = rgba(P.structure, a);
      ctx.lineWidth = width;
      ctx.lineCap = 'butt';
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x0 + 1, -44);
      ctx.lineTo(x1 + 1, 0);
      ctx.strokeStyle = rgba(P.player, 0.52);
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    // 近面板折痕
    ctx.beginPath();
    ctx.moveTo(-plateHalfW + 8, -tailHalfH);
    ctx.lineTo(-plateHalfW + 8, tailHalfH);
    ctx.strokeStyle = rgba(T.deep, 0.55);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    polygonPath(ctx, tail);
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.restore();
  }

  // 2. 主面板（切角深蓝）
  ctx.save();
  ctx.shadowColor = 'rgba(2, 6, 14, 0.62)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.restore();

  const plateGrad = ctx.createLinearGradient(0, -plateHalfH, 0, plateHalfH);
  plateGrad.addColorStop(0, T.panelTop);
  plateGrad.addColorStop(0.42, T.panelMid);
  plateGrad.addColorStop(1, T.panelBot);
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.fillStyle = plateGrad;
  ctx.fill();

  ctx.save();
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.clip();
  // 细网格
  ctx.strokeStyle = rgba(P.player, 0.055);
  ctx.lineWidth = 1;
  for (let x = -plateHalfW + 26; x <= plateHalfW - 26; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, -plateHalfH);
    ctx.lineTo(x, plateHalfH);
    ctx.stroke();
  }
  for (let y = -plateHalfH + 24; y <= plateHalfH - 24; y += 24) {
    ctx.beginPath();
    ctx.moveTo(-plateHalfW, y);
    ctx.lineTo(plateHalfW, y);
    ctx.stroke();
  }
  // 中央暖色 / 翡翠底光
  ctx.save();
  ctx.translate(0, -4);
  ctx.scale(1, 0.44);
  const warm = ctx.createRadialGradient(0, 0, 10, 0, 0, 330);
  warm.addColorStop(0, rgba(T.main, 0.2 * shine));
  warm.addColorStop(0.55, rgba(T.main, 0.06 * shine));
  warm.addColorStop(1, rgba(T.main, 0));
  ctx.fillStyle = warm;
  circlePath(ctx, 0, 0, 330);
  ctx.fill();
  ctx.restore();
  // 斜向拉丝高光
  ctx.save();
  ctx.globalAlpha *= 0.1 * shine;
  ctx.strokeStyle = P.highlight;
  ctx.lineWidth = 18;
  for (const off of [-180, -40, 120]) {
    ctx.beginPath();
    ctx.moveTo(off - 80, -plateHalfH);
    ctx.lineTo(off + 180, plateHalfH);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();

  // 双层边框
  chamferBoxPath(ctx, 0, 0, plateHalfW, plateHalfH, plateCut);
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 10;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 11, plateHalfH - 11, plateCut - 3);
  ctx.strokeStyle = T.main;
  ctx.lineWidth = 3.2;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 12.6, plateHalfH - 12.6, plateCut - 4);
  ctx.strokeStyle = rgba(T.hot, 0.45 * shine);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  chamferBoxPath(ctx, 0, 0, plateHalfW - 20, plateHalfH - 20, plateCut - 7);
  ctx.strokeStyle = rgba(P.player, 0.3);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  // 四角铆钉
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      const rx = sx * (plateHalfW - 31);
      const ry = sy * (plateHalfH - 28);
      circlePath(ctx, rx, ry, 4.2);
      ctx.fillStyle = T.main;
      ctx.fill();
      ctx.strokeStyle = P.seam;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      circlePath(ctx, rx - 1.1, ry - 1.1, 1.3);
      ctx.fillStyle = rgba(P.fireWhite, 0.9);
      ctx.fill();
    }
  }

  // 3. 顶部微标
  ctx.font = '600 13px Consolas, "Cascadia Code", "Courier New", monospace';
  const microW = spacedWidth(ctx, spec.micro, 5);
  ctx.fillStyle = rgba(T.light, 0.9);
  spacedText(ctx, spec.micro, 0, -62, 5, 'fill');
  const microLineIn = microW / 2 + 16;
  const microLineOut = microW / 2 + 86;
  for (const dir of [-1, 1] as const) {
    ctx.beginPath();
    ctx.moveTo(dir * microLineIn, -66);
    ctx.lineTo(dir * microLineOut, -66);
    ctx.strokeStyle = rgba(T.main, 0.55);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    diamondPath(ctx, dir * (microLineOut + 7), -66, 3.6);
    ctx.fillStyle = T.main;
    ctx.fill();
  }

  // 4. 金属大标题
  ctx.font = `900 ${spec.titleFontSize}px "Bahnschrift", "Segoe UI", "Arial Black", sans-serif`;
  const titleText = spec.title;
  const titleTracking = spec.titleTracking;
  const titleBaseline = spec.kind === 'deploy' ? 40 : 38;
  // 投影
  ctx.save();
  ctx.translate(0, 5);
  ctx.fillStyle = rgba(P.seam, 0.8);
  spacedText(ctx, titleText, 0, titleBaseline, titleTracking, 'fill');
  ctx.restore();
  // 深缝描边
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  spacedText(ctx, titleText, 0, titleBaseline, titleTracking, 'stroke');
  // 金属渐变
  const titleGrad = ctx.createLinearGradient(0, titleBaseline - 78, 0, titleBaseline + 6);
  titleGrad.addColorStop(0, P.fireWhite);
  titleGrad.addColorStop(0.2, T.hot);
  titleGrad.addColorStop(0.44, T.light);
  titleGrad.addColorStop(0.68, T.main);
  titleGrad.addColorStop(0.88, T.shade);
  titleGrad.addColorStop(1, T.deep);
  ctx.fillStyle = titleGrad;
  spacedText(ctx, titleText, 0, titleBaseline, titleTracking, 'fill');
  // 顶部高光细线
  ctx.save();
  ctx.beginPath();
  ctx.rect(-360, titleBaseline - 86, 720, 32);
  ctx.clip();
  const glint = ctx.createLinearGradient(0, titleBaseline - 80, 0, titleBaseline - 52);
  glint.addColorStop(0, rgba(P.fireWhite, 0.85 * shine));
  glint.addColorStop(1, rgba(P.fireWhite, 0));
  ctx.fillStyle = glint;
  spacedText(ctx, titleText, 0, titleBaseline, titleTracking, 'fill');
  ctx.restore();

  // 5. 副标
  const subText = spec.subtitle;
  ctx.font = '700 21px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
  const subTracking = 4;
  const subW = spacedWidth(ctx, subText, subTracking);
  ctx.beginPath();
  ctx.moveTo(-subW / 2 - 36, 54);
  ctx.lineTo(-subW / 2 - 142, 54);
  ctx.moveTo(subW / 2 + 36, 54);
  ctx.lineTo(subW / 2 + 142, 54);
  ctx.strokeStyle = rgba(T.main, 0.52);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  for (const dir of [-1, 1] as const) {
    diamondPath(ctx, dir * (subW / 2 + 22), 80, 4.6);
    ctx.fillStyle = spec.kind === 'deploy' ? P.emerald : P.gold;
    ctx.fill();
    ctx.strokeStyle = P.seam;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.fillStyle = P.playerLight;
  spacedText(ctx, subText, 0, 87, subTracking, 'fill');

  // 6. 顶部徽章（压住面板上沿）
  ctx.save();
  ctx.translate(0, -plateHalfH);
  octagonPath(ctx, 28);
  ctx.fillStyle = P.structure;
  ctx.fill();
  ctx.strokeStyle = P.seam;
  ctx.lineWidth = 5;
  ctx.stroke();
  octagonPath(ctx, 23.5);
  ctx.strokeStyle = T.main;
  ctx.lineWidth = 2.6;
  ctx.stroke();
  octagonPath(ctx, 20.5);
  ctx.strokeStyle = rgba(T.hot, 0.6 * shine);
  ctx.lineWidth = 1.1;
  ctx.stroke();
  if (spec.kind === 'deploy') paintDeployEmblem(ctx, T, shine);
  else paintRespawnEmblem(ctx, T, shine);
  ctx.restore();

  ctx.restore();
}

/** 绘制加入战斗横幅（1024 × 320 坐标系，中心为原点） */
export function paintDeployBanner(ctx: CanvasRenderingContext2D, options: SpawnBannerPaintOptions = {}): void {
  paintSpawnBannerInternal(ctx, DEPLOY_BANNER_ART, options);
}

/** 绘制复活横幅（1024 × 320 坐标系，中心为原点） */
export function paintRespawnBanner(ctx: CanvasRenderingContext2D, options: SpawnBannerPaintOptions = {}): void {
  paintSpawnBannerInternal(ctx, RESPAWN_BANNER_ART, options);
}

/* ───────────────────────── 画布渲染（浏览器：烘焙 / 预览） ───────────────────────── */

/** 渲染一帧透明底序列帧画布（默认 512 × 512） */
export function renderSpawnSequenceFrameCanvas(
  kind: SpawnFlowKind,
  side: SpawnArtSide,
  frameIndex: number,
  pixelSize = SPAWN_ART_FRAME_SIZE,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintSpawnSequenceFrame(ctx, kind, side, frameIndex, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / SPAWN_ART_FRAME_SIZE,
  });
  return canvas;
}

/** 渲染 4 × 2 序列帧图集画布（2048 × 1024） */
export function renderSpawnSequenceAtlasCanvas(kind: SpawnFlowKind, side: SpawnArtSide): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SPAWN_ART_ATLAS_WIDTH;
  canvas.height = SPAWN_ART_ATLAS_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  for (let i = 0; i < SPAWN_ART_FRAME_COUNT; i += 1) {
    const col = i % SPAWN_ART_COLS;
    const row = Math.floor(i / SPAWN_ART_COLS);
    const frame = renderSpawnSequenceFrameCanvas(kind, side, i, SPAWN_ART_FRAME_SIZE);
    ctx.drawImage(frame, col * SPAWN_ART_FRAME_SIZE, row * SPAWN_ART_FRAME_SIZE);
  }
  return canvas;
}

/** 渲染复活倒计时环画布（默认 512 × 512；progress 缺省 = 静态满环信标） */
export function renderRespawnRingCanvas(
  side: SpawnArtSide,
  pixelSize = RESPAWN_RING_TEXTURE_SIZE,
  progress?: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintSpawnRing(ctx, side, {
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / RESPAWN_RING_TEXTURE_SIZE,
    ...(progress !== undefined ? { progress } : {}),
  });
  return canvas;
}

/** 渲染横幅画布（默认 1024 × 320，可传 pixelWidth 等比缩放） */
export function renderSpawnBannerCanvas(kind: SpawnFlowKind, pixelWidth = SPAWN_BANNER_WIDTH): HTMLCanvasElement {
  const spec = spawnBannerSpec(kind);
  const scale = pixelWidth / SPAWN_BANNER_WIDTH;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pixelWidth);
  canvas.height = Math.round(SPAWN_BANNER_HEIGHT * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintSpawnBannerInternal(ctx, spec, {
    centerX: canvas.width / 2,
    centerY: canvas.height / 2,
    scale,
  });
  return canvas;
}

/** 渲染加入战斗横幅画布 */
export function renderDeployBannerCanvas(pixelWidth = SPAWN_BANNER_WIDTH): HTMLCanvasElement {
  return renderSpawnBannerCanvas('deploy', pixelWidth);
}

/** 渲染复活横幅画布 */
export function renderRespawnBannerCanvas(pixelWidth = SPAWN_BANNER_WIDTH): HTMLCanvasElement {
  return renderSpawnBannerCanvas('respawn', pixelWidth);
}
