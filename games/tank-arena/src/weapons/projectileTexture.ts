/**
 * 四种武器配套炮弹的程序化贴图层
 *
 * 提供两类绘制 API：
 * - 静态弹药侧视图（弹底在局部 x=0，弹头朝 +X）：
 *   paintProjectileRound / renderProjectileRoundCanvas
 * - 游戏内飞行弹丸俯视图（(centerX, centerY) 为弹体质心/碰撞锚点，朝 rotation 方向匀速直线飞行）：
 *   paintProjectileFlight / renderProjectileFlightCanvas
 *
 * 材质与武器贴图共享 WEAPON_PALETTE 色系，金属圆柱体采用“主色 + 顶部扁平高光带 + 底部暗带 + 深接缝”
 * 的无噪点精密沙盘表现；曳光尾迹与尾焰属于发光体，使用柔和线性/径向透明渐变。
 */

import { WEAPON_PALETTE, rgba } from './weaponTexture';
import type { WeaponKind } from './types';
import {
  FLIGHT_MASTER_ANCHOR,
  FLIGHT_MASTER_HEIGHT,
  FLIGHT_MASTER_WIDTH,
  FLIGHT_MODELS,
  FLIGHT_TEXTURE_HEIGHT,
  FLIGHT_TEXTURE_WIDTH,
  ROUND_MASTER_ORIGIN,
  ROUND_MASTER_SIZE,
  ROUND_MODELS,
  ROUND_TEXTURE_SIZE,
  type FlightModel,
  type RoundBand,
  type RoundMaterial,
  type RoundModel,
  type Vec2Tuple,
} from './projectileModel';

export const PROJECTILE_PALETTE = {
  brass: '#D8AE54',
  brassDark: '#A67F36',
  copper: '#C98B5E',
  tungsten: '#DCE6F2',
  brassSpec: 'rgba(255, 245, 206, 0.62)',
  steelSpec: 'rgba(232, 242, 255, 0.48)',
  warmShade: 'rgba(96, 62, 18, 0.38)',
  coolShade: 'rgba(5, 12, 24, 0.38)',
} as const;

function polygonPath(ctx: CanvasRenderingContext2D, pts: readonly Vec2Tuple[], radius = 0.35): void {
  const n = pts.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const d1x = p1[0] - p0[0];
    const d1y = p1[1] - p0[1];
    const d2x = p2[0] - p1[0];
    const d2y = p2[1] - p1[1];
    const l1 = Math.hypot(d1x, d1y) || 1;
    const l2 = Math.hypot(d2x, d2y) || 1;
    const rr = Math.max(0, Math.min(radius, l1 / 2, l2 / 2));
    const sx = p1[0] - (d1x / l1) * rr;
    const sy = p1[1] - (d1y / l1) * rr;
    const ex = p1[0] + (d2x / l2) * rr;
    const ey = p1[1] + (d2y / l2) * rr;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
    if (rr > 0.02) ctx.arcTo(p1[0], p1[1], ex, ey, rr);
    else ctx.lineTo(p1[0], p1[1]);
  }
  ctx.closePath();
}

function compoundPiecesPath(ctx: CanvasRenderingContext2D, model: RoundModel): void {
  ctx.beginPath();
  for (const p of model.pieces) {
    if (p.points.length === 0) continue;
    ctx.moveTo(p.points[0][0], p.points[0][1]);
    for (let i = 1; i < p.points.length; i++) ctx.lineTo(p.points[i][0], p.points[i][1]);
    ctx.closePath();
  }
}

interface MaterialStyle {
  base: string;
  spec: string;
  shade: string;
  rimAlpha: number;
}

function materialStyle(mat: RoundMaterial, accentColor?: string): MaterialStyle {
  switch (mat) {
    case 'brass':
      return { base: PROJECTILE_PALETTE.brass, spec: PROJECTILE_PALETTE.brassSpec, shade: PROJECTILE_PALETTE.warmShade, rimAlpha: 0.45 };
    case 'brassDark':
      return { base: PROJECTILE_PALETTE.brassDark, spec: rgba(PROJECTILE_PALETTE.brass, 0.35), shade: rgba('#3E280A', 0.4), rimAlpha: 0.25 };
    case 'copper':
      return { base: PROJECTILE_PALETTE.copper, spec: 'rgba(255, 232, 206, 0.58)', shade: 'rgba(110, 58, 28, 0.34)', rimAlpha: 0.4 };
    case 'steel':
      return { base: WEAPON_PALETTE.mechanical, spec: rgba(WEAPON_PALETTE.mechanicalLight, 0.48), shade: PROJECTILE_PALETTE.coolShade, rimAlpha: 0.28 };
    case 'steelMid':
      return { base: WEAPON_PALETTE.mechanicalHi, spec: PROJECTILE_PALETTE.steelSpec, shade: PROJECTILE_PALETTE.coolShade, rimAlpha: 0.32 };
    case 'steelLight':
      return { base: '#AEBED2', spec: 'rgba(246, 250, 255, 0.65)', shade: 'rgba(42, 62, 92, 0.32)', rimAlpha: 0.5 };
    case 'tungsten':
      return { base: PROJECTILE_PALETTE.tungsten, spec: 'rgba(255, 255, 255, 0.85)', shade: 'rgba(68, 92, 124, 0.30)', rimAlpha: 0.65 };
    case 'accent': {
      const c = accentColor ?? '#38BDF8';
      return { base: c, spec: 'rgba(255, 255, 255, 0.45)', shade: 'rgba(7, 16, 30, 0.26)', rimAlpha: 0.4 };
    }
  }
}

/**
 * 画一个金属圆柱侧视件：实色填充 + 底部暗带 + 顶部受光带 + 镜面亮条 + 内倒角 + 深接缝
 */
function paintMetalBody(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  halfHeight: number,
  style: MaterialStyle,
  seamWidth = 1.8,
): void {
  const h = Math.max(0.4, halfHeight);
  ctx.save();
  pathFn();
  ctx.fillStyle = style.base;
  ctx.fill();
  pathFn();
  ctx.clip();

  // 底部背光带
  ctx.fillStyle = style.shade;
  ctx.fillRect(-400, h * 0.38, 800, h * 0.7 + 20);
  // 顶部受光带
  ctx.fillStyle = style.spec;
  ctx.fillRect(-400, -h - 10, 800, h * 0.34 + 10);
  // 镜面细亮线（金属圆柱高光脊）
  ctx.fillStyle = style.spec;
  ctx.fillRect(-400, -h * 0.56, 800, Math.max(0.45, h * 0.16));

  // 内倒角亮边
  pathFn();
  ctx.strokeStyle = `rgba(237, 243, 251, ${style.rimAlpha})`;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();

  pathFn();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = seamWidth;
  ctx.stroke();
}

function drawConformingPaintBand(ctx: CanvasRenderingContext2D, band: RoundBand): void {
  if (band.thin) {
    ctx.fillStyle = rgba(WEAPON_PALETTE.seam, 0.55);
    ctx.fillRect(band.fromX, -band.halfHeight - 2, band.toX - band.fromX, band.halfHeight * 2 + 4);
    return;
  }
  const style = materialStyle(band.material, band.accentColor);
  ctx.fillStyle = style.base;
  ctx.fillRect(band.fromX, -band.halfHeight - 2, band.toX - band.fromX, band.halfHeight * 2 + 4);
}

/* ───────────────────────── 静态弹药绘制 ───────────────────────── */

export interface RoundPaintOptions {
  /** 弹底在目标画布上的像素 X（默认母版原点 (22,64) × scale） */
  originX?: number;
  /** 弹体轴线在目标画布上的像素 Y */
  originY?: number;
  /** 缩放：1 = 母版像素，2 = 256 输出 */
  scale?: number;
  /** 旋转弧度（绕弹底？为方便围绕弹体中心旋转，可先 translate 再 rotate） */
  rotation?: number;
  /** 是否绘制底部接触投影，默认 true */
  shadow?: boolean;
}

function paintRoundModel(ctx: CanvasRenderingContext2D, model: RoundModel, options: RoundPaintOptions): void {
  if (options.shadow !== false) {
    const cy = model.maxRadius + 4.2;
    ctx.save();
    ctx.translate(model.totalLength * 0.5, cy);
    ctx.scale(model.totalLength * 0.56, 5.2);
    const g = ctx.createRadialGradient(0, 0, 0.15, 0, 0, 1);
    g.addColorStop(0, 'rgba(3, 8, 18, 0.48)');
    g.addColorStop(0.65, 'rgba(3, 8, 18, 0.22)');
    g.addColorStop(1, 'rgba(3, 8, 18, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 尾翼片（画在主体下层，从卡瓣/弹托背后伸出）
  for (const fin of model.fins) {
    paintMetalBody(
      ctx,
      () => polygonPath(ctx, fin.points, 0.5),
      9,
      materialStyle('steelLight'),
      1.6,
    );
  }

  // 主体各段
  for (const piece of model.pieces) {
    paintMetalBody(
      ctx,
      () => polygonPath(ctx, piece.points, piece.cornerRadius ?? 0.35),
      piece.halfHeight,
      materialStyle(piece.material, piece.accentColor),
      1.7,
    );
  }

  // 非外凸环带：裁剪在本体与尾翼联合轮廓内，紧贴卵形弧线不越界
  const conforming = model.bands.filter((b) => !b.protruding);
  if (conforming.length > 0) {
    ctx.save();
    compoundPiecesPath(ctx, model);
    ctx.clip();
    // 先平涂漆面环带（无外黑框）
    for (const b of conforming) drawConformingPaintBand(ctx, b);
    // 再统一罩一层与弹轴一致的圆柱明暗薄层，使漆带与金属曲面的受光完全同步
    const h = model.maxRadius;
    ctx.fillStyle = 'rgba(255, 248, 224, 0.10)';
    ctx.fillRect(-10, -h - 2, 200, h * 0.52 + 2);
    ctx.fillStyle = 'rgba(7, 16, 30, 0.12)';
    ctx.fillRect(-10, h * 0.42, 200, h);
    // 细槽线最后压上保持锐利
    for (const b of conforming) if (b.thin) drawConformingPaintBand(ctx, b);
    ctx.restore();
  }

  // 外凸弹带 / 加强筋（画在本体上层，有金属立体感）
  for (const b of model.bands) {
    if (!b.protruding) continue;
    const style = materialStyle(b.material, b.accentColor);
    const w = b.toX - b.fromX;
    paintMetalBody(
      ctx,
      () => {
        ctx.beginPath();
        ctx.rect(b.fromX, -b.halfHeight, w, b.halfHeight * 2);
      },
      b.halfHeight,
      style,
      1.4,
    );
  }
}

/** 在给定 2D 上下文绘制一发静态弹药侧视图 */
export function paintProjectileRound(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  options: RoundPaintOptions = {},
): void {
  const model = ROUND_MODELS[id];
  const scale = options.scale ?? 1;
  const originX = options.originX ?? ROUND_MASTER_ORIGIN[0] * scale;
  const originY = options.originY ?? ROUND_MASTER_ORIGIN[1] * scale;

  ctx.save();
  ctx.translate(originX, originY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  paintRoundModel(ctx, model, options);
  ctx.restore();
}

export interface RoundRenderOptions {
  pixelSize?: number;
  shadow?: boolean;
}

/** 渲染一张静态弹药 128 母版（默认输出 256×256）透明底贴图 */
export function renderProjectileRoundCanvas(
  id: WeaponKind,
  options: RoundRenderOptions = {},
): HTMLCanvasElement {
  const pixelSize = options.pixelSize ?? ROUND_TEXTURE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  const unit = pixelSize / ROUND_MASTER_SIZE;
  paintProjectileRound(ctx, id, {
    originX: ROUND_MASTER_ORIGIN[0] * unit,
    originY: ROUND_MASTER_ORIGIN[1] * unit,
    scale: unit,
    shadow: options.shadow,
  });
  return canvas;
}

/* ───────────────────────── 飞行弹丸绘制 ───────────────────────── */

export interface FlightPaintOptions {
  /** 弹体质心/碰撞锚点在目标画布上的像素 X */
  centerX?: number;
  centerY?: number;
  /** 屏幕像素 / 母版单位（推荐用 recommendedFlightScale(每格像素) 计算） */
  scale?: number;
  /** 飞行方向角（弧度）：0 = 朝 +X 匀速直线飞行 */
  rotation?: number;
  /** 尾迹长度倍率（默认 1，可按速度拉伸） */
  trailScale?: number;
  /** 是否绘制曳光尾迹/尾焰烟团（false 时只画裸弹体），默认 true */
  trail?: boolean;
}

function paintTrail(ctx: CanvasRenderingContext2D, m: FlightModel, trailScale: number): void {
  const t = m.trail;
  const fromX = t.fromX;
  const toX = fromX + (t.toX - fromX) * trailScale;

  // 离散烟团（在尾焰下层）
  if (t.puffs) {
    for (const p of t.puffs) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = t.kind === 'flameSmoke' ? rgba('#94A3B8', p.alpha * 0.85) : rgba(m.tracerColor, p.alpha);
      ctx.fill();
      if (t.kind === 'flameSmoke') {
        ctx.beginPath();
        ctx.arc(p.x + p.r * 0.2, p.y - p.r * 0.12, p.r * 0.62, 0, Math.PI * 2);
        ctx.fillStyle = rgba(t.color, p.alpha * 0.85);
        ctx.fill();
      }
    }
  }

  // 外层柔光尾迹
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(fromX, -t.halfWidthStart * 2.1);
  ctx.lineTo(toX, -t.halfWidthEnd * 1.6);
  ctx.lineTo(toX, t.halfWidthEnd * 1.6);
  ctx.lineTo(fromX, t.halfWidthStart * 2.1);
  ctx.closePath();
  const glowGrad = ctx.createLinearGradient(fromX, 0, toX, 0);
  glowGrad.addColorStop(0, rgba(t.color, t.kind === 'flameSmoke' ? 0.38 : 0.26));
  glowGrad.addColorStop(0.4, rgba(t.color, 0.1));
  glowGrad.addColorStop(1, rgba(t.color, 0));
  ctx.fillStyle = glowGrad;
  ctx.fill();

  // 主尾迹色带（渐收）
  ctx.beginPath();
  ctx.moveTo(fromX, -t.halfWidthStart);
  ctx.quadraticCurveTo((fromX + toX) * 0.5, -t.halfWidthStart * 0.42, toX, 0);
  ctx.quadraticCurveTo((fromX + toX) * 0.5, t.halfWidthStart * 0.42, fromX, t.halfWidthStart);
  ctx.closePath();
  const bodyGrad = ctx.createLinearGradient(fromX, 0, toX, 0);
  if (t.kind === 'flameSmoke') {
    bodyGrad.addColorStop(0, rgba('#FEF08A', 0.98));
    bodyGrad.addColorStop(0.22, rgba(t.color, 0.92));
    bodyGrad.addColorStop(0.65, rgba('#EA580C', 0.4));
    bodyGrad.addColorStop(1, rgba(t.color, 0));
  } else {
    bodyGrad.addColorStop(0, rgba(t.color, 0.95));
    bodyGrad.addColorStop(0.3, rgba(t.color, 0.62));
    bodyGrad.addColorStop(1, rgba(t.color, 0));
  }
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  // 亮核细线（尾焰核心或曳光芯）
  const coreEnd = fromX + (toX - fromX) * (t.kind === 'flameSmoke' ? 0.45 : 0.55);
  ctx.beginPath();
  ctx.moveTo(fromX, -t.halfWidthStart * 0.36);
  ctx.lineTo(coreEnd, 0);
  ctx.lineTo(fromX, t.halfWidthStart * 0.36);
  ctx.closePath();
  const coreGrad = ctx.createLinearGradient(fromX, 0, coreEnd, 0);
  coreGrad.addColorStop(0, rgba(t.coreColor, 0.95));
  coreGrad.addColorStop(1, rgba(t.coreColor, 0));
  ctx.fillStyle = coreGrad;
  ctx.fill();

  // 弹尾热光环
  const hotR = t.halfWidthStart * 2.6;
  const rg = ctx.createRadialGradient(fromX, 0, 0, fromX, 0, hotR);
  rg.addColorStop(0, rgba(t.coreColor, 0.42));
  rg.addColorStop(0.5, rgba(t.color, 0.18));
  rg.addColorStop(1, rgba(t.color, 0));
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.arc(fromX, 0, hotR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 高速穿甲弹的微弱气流流线（直线斜掠，不弯曲）
  if (t.speedLines) {
    ctx.save();
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(m.noseLocalX * 0.4, 0, fromX + (toX - fromX) * 0.55, 0);
      g.addColorStop(0, rgba(t.coreColor, 0.42));
      g.addColorStop(0.4, rgba(t.color, 0.22));
      g.addColorStop(1, rgba(t.color, 0));
      ctx.strokeStyle = g;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(m.noseLocalX * 0.45, side * (m.halfWidth + 0.6));
      ctx.lineTo(fromX + (toX - fromX) * 0.55, side * (m.halfWidth + 3.2));
      ctx.stroke();
    }
    ctx.restore();
  }
}

/** 画飞行弹体本体（局部原点为碰撞锚点） */
function paintFlightBody(ctx: CanvasRenderingContext2D, m: FlightModel): void {
  const tx = m.tailLocalX;
  const nx = m.noseLocalX;
  const hw = m.halfWidth;

  // 标准炮尾翼稳定杆的尾部小翼片
  if (m.bodyStyle === 'apfsdsRod') {
    for (const side of [-1, 1]) {
      const pts: Vec2Tuple[] = [
        [tx + 0.5, side * 1.0],
        [tx + 4.5, side * 1.0],
        [tx + 2.2, side * 3.0],
        [tx - 1.4, side * 3.0],
      ];
      polygonPath(ctx, pts, 0.25);
      ctx.fillStyle = '#AEBED2';
      ctx.fill();
      ctx.strokeStyle = WEAPON_PALETTE.seam;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }

  let bodyPts: Vec2Tuple[];
  let fill: string = WEAPON_PALETTE.ceramic;
  if (m.bodyStyle === 'rifleBullet') {
    bodyPts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const x = tx + (nx - tx) * t;
      const h = 0.3 + (hw - 0.3) * Math.pow(1 - t * t * t, 0.85);
      bodyPts.push([x, -h]);
    }
    for (let i = 10; i >= 0; i--) {
      const t = i / 10;
      const x = tx + (nx - tx) * t;
      const h = 0.3 + (hw - 0.3) * Math.pow(1 - t * t * t, 0.85);
      bodyPts.push([x, h]);
    }
    fill = '#E8D3AE';
  } else if (m.bodyStyle === 'apfsdsRod') {
    bodyPts = [
      [tx, -hw * 0.86],
      [nx - 2.4, -hw],
      [nx, 0],
      [nx - 2.4, hw],
      [tx, hw * 0.86],
    ];
    fill = '#E2ECF8';
  } else {
    // cannonShell / heavyShell 用卵形曲线
    bodyPts = [];
    const p = m.bodyStyle === 'heavyShell' ? 1.1 : 1.2;
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      bodyPts.push([tx + (nx - tx) * t, -(0.7 + (hw - 0.7) * Math.pow(1 - t * t, p))]);
    }
    for (let i = 12; i >= 0; i--) {
      const t = i / 12;
      bodyPts.push([tx + (nx - tx) * t, 0.7 + (hw - 0.7) * Math.pow(1 - t * t, p)]);
    }
    fill = m.bodyStyle === 'heavyShell' ? WEAPON_PALETTE.mechanical : WEAPON_PALETTE.mechanicalHi;
  }

  const bodyPath = () => polygonPath(ctx, bodyPts, 0.25);
  ctx.save();
  bodyPath();
  ctx.fillStyle = fill;
  ctx.fill();
  bodyPath();
  ctx.clip();

  // 弹体圆柱高光/暗边
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(tx - 2, -hw, nx - tx + 4, Math.max(0.5, hw * 0.42));
  ctx.fillStyle = 'rgba(7,16,30,0.25)';
  ctx.fillRect(tx - 2, hw * 0.4, nx - tx + 4, hw + 2);

  if (m.bodyStyle === 'rifleBullet') {
    // 机枪曳光弹绿色弹尖
    ctx.fillStyle = m.accentColor;
    ctx.fillRect(nx - 3.2, -hw, 5, hw * 2);
  }
  if (m.bodyStyle === 'cannonShell') {
    ctx.fillStyle = m.accentColor;
    ctx.fillRect(-1.5, -hw, 2.6, hw * 2);
    // 亮钢弹头帽
    ctx.fillStyle = WEAPON_PALETTE.ceramic;
    ctx.fillRect(nx - 3.6, -hw, 5, hw * 2);
  } else if (m.bodyStyle === 'apfsdsRod') {
    ctx.fillStyle = m.accentColor;
    ctx.fillRect(tx + 2.2, -hw, 1.6, hw * 2);
  } else if (m.bodyStyle === 'heavyShell') {
    // 铜弹带 + 橙色攻坚环带 + 引信钢帽
    ctx.fillStyle = PROJECTILE_PALETTE.brass;
    ctx.fillRect(tx + 0.8, -hw, 2.4, hw * 2);
    ctx.fillStyle = m.accentColor;
    ctx.fillRect(1.2, -hw, 2.8, hw * 2);
    ctx.fillStyle = '#C7D3E4';
    ctx.fillRect(nx - 2.6, -hw, 3.5, hw * 2);
  }
  ctx.restore();

  bodyPath();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 1.1;
  ctx.stroke();
}

function paintFlightModel(ctx: CanvasRenderingContext2D, m: FlightModel, options: FlightPaintOptions): void {
  const drawTrail = options.trail !== false;
  if (drawTrail) paintTrail(ctx, m, options.trailScale ?? 1);
  paintFlightBody(ctx, m);
}

/** 在给定 2D 上下文绘制飞行中的炮弹（含曳光/尾焰）；centerX/centerY 为碰撞锚点 */
export function paintProjectileFlight(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  options: FlightPaintOptions = {},
): void {
  const m = FLIGHT_MODELS[id];
  ctx.save();
  ctx.translate(options.centerX ?? FLIGHT_MASTER_ANCHOR[0], options.centerY ?? FLIGHT_MASTER_ANCHOR[1]);
  if (options.rotation) ctx.rotate(options.rotation);
  const s = options.scale ?? 1;
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  paintFlightModel(ctx, m, options);
  ctx.restore();
}

export interface FlightRenderOptions {
  pixelWidth?: number;
  pixelHeight?: number;
  trailScale?: number;
  trail?: boolean;
}

/** 渲染一张飞行弹丸贴图（默认 256×128 RGBA，锚点像素 (172, 64)） */
export function renderProjectileFlightCanvas(
  id: WeaponKind,
  options: FlightRenderOptions = {},
): HTMLCanvasElement {
  const w = options.pixelWidth ?? FLIGHT_TEXTURE_WIDTH;
  const h = options.pixelHeight ?? FLIGHT_TEXTURE_HEIGHT;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintProjectileFlight(ctx, id, {
    centerX: FLIGHT_MASTER_ANCHOR[0] * (w / FLIGHT_MASTER_WIDTH),
    centerY: FLIGHT_MASTER_ANCHOR[1] * (h / FLIGHT_MASTER_HEIGHT),
    scale: w / FLIGHT_MASTER_WIDTH,
    trailScale: options.trailScale,
    trail: options.trail,
  });
  return canvas;
}
