/**
 * 炮台转盘探测器程序化贴图层（Canvas 2D，64 × 64 母版，默认 256 × 256 @4× 输出）
 *
 * 与 detectorArtModel 的建模数据一一对应，沿用底盘 / 武器 / 基地的「精密沙盘」视觉语言：
 * 实色填充 + 内侧倒角高光 + 深接缝外框 + 铆钉 / 分缝，只有镜头、光环与状态灯使用柔和径向渐变；
 * 提供以下绘制 API：
 * - paintDetector：按种类（infrared / radar）绘制探测器精灵（锚点 = 安装中心，+X 为探测正前方）；
 * - renderDetectorCanvas：浏览器环境渲染透明底 RGBA 画布（供烘焙与预览使用）；
 * - paintDetectorOnPlatform：按「探测器在炮台转盘上」的安装位置，把探测器画到某底盘的转动平台上
 *   （随 platformRotation 一起绕转盘中心回转，与 paintChassis / paintTurretPlatform 同一套坐标）。
 *
 * 只引用本目录 ./detectorArtModel 与 ../chassis/chassisModel 的类型，不触碰整合版 / 渲染 / 音频。
 */

import type { ChassisId } from '../chassis/chassisModel';
import {
  DETECTOR_ART_ANCHOR,
  DETECTOR_ART_MASTER_SIZE,
  DETECTOR_ART_PALETTE,
  DETECTOR_ART_TEXTURE_SCALE,
  DETECTOR_ART_TEXTURE_SIZE,
  detectorArtModelOf,
  detectorPlatformMount,
  type DetectorArtKind,
  type DetectorBaseModel,
  type DetectorVec2,
  type InfraredDetectorArtModel,
  type RadarDetectorArtModel,
} from './detectorArtModel';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const PAL = DETECTOR_ART_PALETTE;

export const DETECTOR_ART_TEXTURE_META = {
  masterSize: DETECTOR_ART_MASTER_SIZE,
  anchor: { x: DETECTOR_ART_ANCHOR[0], y: DETECTOR_ART_ANCHOR[1] },
  pixels: DETECTOR_ART_TEXTURE_SIZE,
  scale: DETECTOR_ART_TEXTURE_SCALE,
} as const;

/* ───────────────────────── 基础工具 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.min(1, Math.max(0, alpha))})`;
}

/** 以 (cx, cy) 为中心的 45° 切角矩形路径（直线切面） */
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

function circlePath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0, r), 0, TAU);
}

/** 精密沙盘通用块体：实色填充 → 裁切内倒角高光 → 深接缝外框 */
function bevelFill(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  fill: string,
  options: { seamWidth?: number; highlightAlpha?: number } = {},
): void {
  const seamWidth = options.seamWidth ?? 1.7;
  const highlightAlpha = options.highlightAlpha ?? 0.42;
  ctx.save();
  pathFn();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.save();
  pathFn();
  ctx.clip();
  pathFn();
  ctx.strokeStyle = rgba(PAL.highlight, highlightAlpha);
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();
  pathFn();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = seamWidth;
  ctx.stroke();
  ctx.restore();
}

function paintRivet(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  circlePath(ctx, x, y, radius);
  ctx.fillStyle = PAL.ceramicShade;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = Math.max(0.5, radius * 0.7);
  ctx.stroke();
  circlePath(ctx, x - radius * 0.24, y - radius * 0.24, radius * 0.36);
  ctx.fillStyle = rgba(PAL.highlight, 0.85);
  ctx.fill();
}

/** 发光光晕（径向渐变，只用于镜头 / 光环 / 状态灯） */
function paintGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  if (alpha <= 0 || radius <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, rgba(color, 0.55 * alpha));
  g.addColorStop(0.45, rgba(color, 0.24 * alpha));
  g.addColorStop(1, rgba(color, 0));
  ctx.save();
  ctx.fillStyle = g;
  circlePath(ctx, x, y, radius);
  ctx.fill();
  ctx.restore();
}

function paintGroundShadow(ctx: CanvasRenderingContext2D, base: DetectorBaseModel): void {
  ctx.save();
  ctx.translate(0.4, 1.35);
  ctx.scale(1, (base.halfH + 2.2) / (base.halfW + 2.4));
  const r = base.halfW + 2.4;
  const g = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r);
  g.addColorStop(0, 'rgba(2, 6, 14, 0.46)');
  g.addColorStop(0.7, 'rgba(2, 6, 14, 0.26)');
  g.addColorStop(1, 'rgba(2, 6, 14, 0)');
  ctx.fillStyle = g;
  circlePath(ctx, 0, 0, r);
  ctx.fill();
  ctx.restore();
}

/* ───────────────────────── 共用转盘卡座 ───────────────────────── */

function paintBase(ctx: CanvasRenderingContext2D, base: DetectorBaseModel, accent: string): void {
  // 左右夹持耳（压住转盘盘缘的卡扣）
  for (const side of [-1, 1] as const) {
    const cy = side * (base.halfH + base.clampLug / 2 - 0.2);
    bevelFill(
      ctx,
      () => chamferBoxPath(ctx, 0, cy, base.clampHalfW, base.clampLug / 2 + 0.3, 0.55),
      PAL.mechanicalHi,
      { seamWidth: 1.15, highlightAlpha: 0.32 },
    );
    ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.8);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(-base.clampHalfW + 1.0, cy);
    ctx.lineTo(base.clampHalfW - 1.0, cy);
    ctx.stroke();
  }

  // 卡座底板：机械蓝灰切角矩形
  bevelFill(
    ctx,
    () => chamferBoxPath(ctx, 0, 0, base.halfW, base.halfH, base.cut),
    PAL.mechanical,
    { seamWidth: 1.85, highlightAlpha: 0.38 },
  );

  // 内嵌面板细线 + 前端识别色定位缺口
  chamferBoxPath(ctx, 0, 0, base.halfW - 1.15, base.halfH - 1.15, Math.max(0.4, base.cut - 0.5));
  ctx.strokeStyle = rgba(PAL.mechanicalLight, 0.55);
  ctx.lineWidth = 0.55;
  ctx.stroke();
  chamferBoxPath(ctx, base.halfW - 0.95, 0, 0.32, 1.9, 0.2);
  ctx.fillStyle = accent;
  ctx.fill();

  // 四角固定铆钉
  const rx = base.halfW - base.rivetInset;
  const ry = base.halfH - base.rivetInset;
  for (const sx of [-1, 1] as const) {
    for (const sy of [-1, 1] as const) {
      paintRivet(ctx, sx * rx, sy * ry, base.rivetRadius);
    }
  }
}

/* ───────────────────────── 红外探测器：陶瓷扫描头 + 琥珀橙镜头 ───────────────────────── */

function paintInfraredBody(
  ctx: CanvasRenderingContext2D,
  model: InfraredDetectorArtModel,
  glow: number,
): void {
  const { hood, lens, coolingFins, scanFan, statusLed } = model;

  // 底座前端 ±halfAngleDeg 扇扫刻线（角度取自红外规格，直观表达扫描扇区）
  const half = scanFan.halfAngleDeg * DEG;
  for (const side of [-1, 0, 1] as const) {
    const a = side * half;
    const ex = scanFan.originX + Math.cos(a) * scanFan.length;
    const ey = Math.sin(a) * scanFan.length;
    ctx.strokeStyle = PAL.seam;
    ctx.lineWidth = 1.35;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(scanFan.originX, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.strokeStyle = side === 0 ? rgba(PAL.irGlow, 0.95) : rgba(PAL.irLens, 0.95);
    ctx.lineWidth = 0.62;
    ctx.beginPath();
    ctx.moveTo(scanFan.originX, 0);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    circlePath(ctx, ex, ey, 0.34);
    ctx.fillStyle = side === 0 ? PAL.irCore : PAL.irGlow;
    ctx.fill();
  }

  // 尾部散热鳍片（5 片水平鳍片）
  for (let i = 0; i < coolingFins.count; i += 1) {
    const t = coolingFins.count > 1 ? i / (coolingFins.count - 1) : 0.5;
    const fy = -coolingFins.halfSpanY + t * coolingFins.halfSpanY * 2;
    const cx = (coolingFins.fromX + coolingFins.toX) / 2;
    const halfW = (coolingFins.toX - coolingFins.fromX) / 2;
    bevelFill(
      ctx,
      () => chamferBoxPath(ctx, cx, fy, halfW, coolingFins.thickness / 2, 0.28),
      PAL.mechanicalHi,
      { seamWidth: 0.55, highlightAlpha: 0.34 },
    );
  }

  // 陶瓷扫描头外壳（切角矩形 + 细拉丝纹）
  const hoodPath = () => chamferBoxPath(ctx, hood.centerX, 0, hood.halfW, hood.halfH, hood.cut);
  ctx.save();
  hoodPath();
  ctx.fillStyle = PAL.ceramic;
  ctx.fill();
  ctx.save();
  hoodPath();
  ctx.clip();
  ctx.lineWidth = 0.55;
  for (let gy = -hood.halfH + 1.2; gy <= hood.halfH; gy += 2.35) {
    ctx.strokeStyle = rgba(PAL.highlight, 0.075);
    ctx.beginPath();
    ctx.moveTo(hood.centerX - hood.halfW - 1, gy);
    ctx.lineTo(hood.centerX + hood.halfW + 1, gy);
    ctx.stroke();
    ctx.strokeStyle = rgba(PAL.seam, 0.035);
    ctx.beginPath();
    ctx.moveTo(hood.centerX - hood.halfW - 1, gy + 0.65);
    ctx.lineTo(hood.centerX + hood.halfW + 1, gy + 0.65);
    ctx.stroke();
  }
  hoodPath();
  ctx.strokeStyle = rgba(PAL.highlight, 0.62);
  ctx.lineWidth = 2.0;
  ctx.stroke();
  ctx.restore();
  hoodPath();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 1.65;
  ctx.stroke();
  ctx.restore();

  // 外壳顶部加强筋（陶瓷暗面窄条）
  bevelFill(
    ctx,
    () => chamferBoxPath(ctx, -3.55, 2.55, 1.35, 0.78, 0.3),
    PAL.ceramicShade,
    { seamWidth: 0.55, highlightAlpha: 0.3 },
  );
  circlePath(ctx, -3.55, 2.55, 0.28);
  ctx.fillStyle = PAL.irLens;
  ctx.fill();

  // 前端红外镜头：深色镜框 → 琥珀橙渐变镜片 → 同心镜头环 → 高热芯
  const lx = lens.centerX;
  const ly = 0;
  paintGlow(ctx, lx + 0.35, ly, lens.halfH + 2.6, PAL.irLens, 0.85 * glow);
  bevelFill(
    ctx,
    () => chamferBoxPath(ctx, lx, ly, lens.halfW + 0.55, lens.halfH + 0.55, lens.cut + 0.35),
    PAL.structure,
    { seamWidth: 1.35, highlightAlpha: 0.2 },
  );

  const glassPath = () => chamferBoxPath(ctx, lx, ly, lens.halfW, lens.halfH, lens.cut);
  ctx.save();
  glassPath();
  ctx.clip();
  const lg = ctx.createRadialGradient(lx + 0.55, ly - 0.3, 0.15, lx + 0.15, ly, lens.halfH + 1.1);
  lg.addColorStop(0, PAL.irCore);
  lg.addColorStop(0.28, PAL.irGlow);
  lg.addColorStop(0.66, PAL.irLens);
  lg.addColorStop(1, PAL.irDeep);
  ctx.fillStyle = lg;
  ctx.fillRect(lx - lens.halfW - 1, ly - lens.halfH - 1, lens.halfW * 2 + 2, lens.halfH * 2 + 2);

  // 镜片内暗角（上下深色边）
  const shade = ctx.createLinearGradient(0, ly - lens.halfH, 0, ly + lens.halfH);
  shade.addColorStop(0, 'rgba(11, 20, 36, 0.42)');
  shade.addColorStop(0.28, 'rgba(11, 20, 36, 0)');
  shade.addColorStop(0.72, 'rgba(11, 20, 36, 0)');
  shade.addColorStop(1, 'rgba(11, 20, 36, 0.46)');
  ctx.fillStyle = shade;
  ctx.fillRect(lx - lens.halfW - 1, ly - lens.halfH - 1, lens.halfW * 2 + 2, lens.halfH * 2 + 2);

  // 同心镜头环
  const ringA = 0.35 + 0.5 * glow;
  circlePath(ctx, lx + 0.1, ly, lens.ringRadius);
  ctx.strokeStyle = rgba(PAL.irCore, ringA);
  ctx.lineWidth = 0.72;
  ctx.stroke();
  circlePath(ctx, lx + 0.1, ly, lens.ringRadius * 0.58);
  ctx.strokeStyle = rgba(PAL.irCore, ringA * 0.72);
  ctx.lineWidth = 0.5;
  ctx.stroke();

  // 高热芯
  const hot = ctx.createRadialGradient(lx + 0.3, ly - 0.1, 0.05, lx + 0.25, ly, lens.hotRadius);
  hot.addColorStop(0, '#FFFFFF');
  hot.addColorStop(0.55, PAL.irCore);
  hot.addColorStop(1, rgba(PAL.irGlow, 0.15));
  ctx.fillStyle = hot;
  circlePath(ctx, lx + 0.25, ly, lens.hotRadius);
  ctx.fill();

  // 镜片高光弧
  ctx.beginPath();
  ctx.arc(lx + 0.15, ly, lens.ringRadius * 0.84, -142 * DEG, -74 * DEG);
  ctx.strokeStyle = rgba('#FFFFFF', 0.85);
  ctx.lineWidth = 0.55;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
  glassPath();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // 镜头上下固定卡扣
  for (const side of [-1, 1] as const) {
    bevelFill(
      ctx,
      () => chamferBoxPath(ctx, lx - 0.25, side * (lens.halfH + 0.18), 1.2, 0.42, 0.16),
      PAL.mechanicalHi,
      { seamWidth: 0.5, highlightAlpha: 0.3 },
    );
  }

  // 状态指示灯（琥珀橙）
  paintGlow(ctx, statusLed.x, statusLed.y, statusLed.radius * 3.2, PAL.irGlow, 0.8 * glow);
  circlePath(ctx, statusLed.x, statusLed.y, statusLed.radius + 0.34);
  ctx.fillStyle = PAL.structure;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 0.5;
  ctx.stroke();
  const led = ctx.createRadialGradient(
    statusLed.x - statusLed.radius * 0.25,
    statusLed.y - statusLed.radius * 0.25,
    0.05,
    statusLed.x,
    statusLed.y,
    statusLed.radius,
  );
  led.addColorStop(0, PAL.irCore);
  led.addColorStop(0.55, PAL.irGlow);
  led.addColorStop(1, PAL.irLens);
  ctx.fillStyle = led;
  circlePath(ctx, statusLed.x, statusLed.y, statusLed.radius);
  ctx.fill();
}

/* ───────────────────────── 雷达探测器：8 段陶瓷外环 + 四段青辉光环 ───────────────────────── */

function paintRadarBody(
  ctx: CanvasRenderingContext2D,
  model: RadarDetectorArtModel,
  glow: number,
): void {
  const { dish, ticks, struts, emitters, emitterCore, connector, statusLed } = model;

  // 尾部馈电 / IFF 应答机接线舱
  bevelFill(
    ctx,
    () => chamferBoxPath(ctx, connector.centerX, 0, connector.halfW, connector.halfH, connector.cut),
    PAL.mechanicalHi,
    { seamWidth: 1.2, highlightAlpha: 0.34 },
  );
  for (const side of [-1, 1] as const) {
    paintRivet(ctx, connector.centerX, side * (connector.halfH - 0.75), 0.42);
  }
  ctx.strokeStyle = rgba(PAL.seam, 0.75);
  ctx.lineWidth = 0.55;
  for (const gy of [-0.6, 0.6]) {
    ctx.beginPath();
    ctx.moveTo(connector.centerX - connector.halfW + 0.6, gy);
    ctx.lineTo(connector.centerX + connector.halfW - 0.6, gy);
    ctx.stroke();
  }

  const dx = dish.centerX;
  const dy = 0;

  // 天线盘底衬 + 青辉外晕
  paintGlow(ctx, dx, dy, dish.outerRadius + 3.2, PAL.radarDish, 0.75 * glow);
  circlePath(ctx, dx, dy, dish.outerRadius + 0.55);
  ctx.fillStyle = PAL.structure;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 8 段陶瓷外环（每段 45° − gapDeg，留缝）
  const segSpan = TAU / dish.segments;
  const gap = dish.gapDeg * DEG;
  for (let i = 0; i < dish.segments; i += 1) {
    const a0 = i * segSpan + gap / 2;
    const a1 = (i + 1) * segSpan - gap / 2;
    const steps = 7;
    ctx.save();
    ctx.beginPath();
    for (let s = 0; s <= steps; s += 1) {
      const a = a0 + ((a1 - a0) * s) / steps;
      const px = dx + Math.cos(a) * dish.outerRadius;
      const py = dy + Math.sin(a) * dish.outerRadius;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let s = steps; s >= 0; s -= 1) {
      const a = a0 + ((a1 - a0) * s) / steps;
      ctx.lineTo(dx + Math.cos(a) * dish.innerRadius, dy + Math.sin(a) * dish.innerRadius);
    }
    ctx.closePath();
    ctx.fillStyle = PAL.ceramic;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.arc(dx, dy, dish.outerRadius - 0.72, a0, a1);
    ctx.strokeStyle = rgba(PAL.highlight, 0.72);
    ctx.lineWidth = 1.0;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(dx, dy, dish.innerRadius + 0.82, a0, a1);
    ctx.strokeStyle = rgba(PAL.ceramicShade, 0.92);
    ctx.lineWidth = 1.0;
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = PAL.seam;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    ctx.restore();
    const mid = (a0 + a1) / 2;
    const midR = (dish.innerRadius + dish.outerRadius) / 2;
    paintRivet(ctx, dx + Math.cos(mid) * midR, dy + Math.sin(mid) * midR, dish.rivetRadius);
  }

  // 机械内盘
  circlePath(ctx, dx, dy, dish.innerRadius - 0.1);
  ctx.fillStyle = PAL.mechanical;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  for (const k of [0.82, 0.56]) {
    circlePath(ctx, dx, dy, (dish.innerRadius - 0.1) * k);
    ctx.strokeStyle = rgba(PAL.seam, 0.62);
    ctx.lineWidth = 0.55;
    ctx.stroke();
  }

  // 8 向阵元刻度
  for (let k = 0; k < ticks.count; k += 1) {
    const a = (k / ticks.count) * TAU;
    ctx.strokeStyle = rgba(PAL.ceramicShade, 0.78);
    ctx.lineWidth = 0.62;
    ctx.beginPath();
    ctx.moveTo(dx + Math.cos(a) * ticks.innerRadius, dy + Math.sin(a) * ticks.innerRadius);
    ctx.lineTo(dx + Math.cos(a) * ticks.outerRadius, dy + Math.sin(a) * ticks.outerRadius);
    ctx.stroke();
  }

  // 十字馈线（0° / 90° / 180° / 270°）
  for (let k = 0; k < struts.count; k += 1) {
    const a = (k / struts.count) * TAU;
    const x0 = dx + Math.cos(a) * 1.75;
    const y0 = dy + Math.sin(a) * 1.75;
    const x1 = dx + Math.cos(a) * (dish.innerRadius - 0.45);
    const y1 = dy + Math.sin(a) * (dish.innerRadius - 0.45);
    ctx.strokeStyle = PAL.seam;
    ctx.lineWidth = struts.width + 0.85;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.strokeStyle = PAL.mechanicalLight;
    ctx.lineWidth = struts.width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    circlePath(ctx, x1, y1, 0.42);
    ctx.fillStyle = PAL.ceramicShade;
    ctx.fill();
    ctx.strokeStyle = PAL.seam;
    ctx.lineWidth = 0.45;
    ctx.stroke();
  }

  // 四段式青辉光环（与基地反应堆光环同语言：间隙居中于 0/90/180/270 十字馈线上）
  const span = emitters.spanDeg * DEG;
  for (let k = 0; k < emitters.arcs; k += 1) {
    const center = (k * TAU) / emitters.arcs + TAU / (emitters.arcs * 2);
    const a0 = center - span / 2;
    const a1 = center + span / 2;
    const drawArc = (color: string, width: number) => {
      ctx.beginPath();
      ctx.arc(dx, dy, emitters.arcRadius, a0, a1);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.stroke();
    };
    if (glow > 0) drawArc(rgba(PAL.radarDish, 0.16 * glow), emitters.width + 3.4);
    drawArc(PAL.seam, emitters.width + 1.6);
    drawArc(rgba(PAL.radarDish, 0.55 + 0.45 * glow), emitters.width);
    drawArc(rgba(PAL.radarGlow, 0.5 + 0.5 * glow), emitters.width * 0.55);
    drawArc(rgba(PAL.radarCore, 0.55 + 0.45 * glow), emitters.width * 0.22);
  }

  // 中央发射穹顶 + 高热芯
  circlePath(ctx, dx, dy, emitterCore.radius);
  ctx.fillStyle = PAL.structure;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 1.25;
  ctx.stroke();
  const dome = ctx.createRadialGradient(
    dx + 0.35,
    dy - 0.35,
    0.12,
    dx,
    dy,
    emitterCore.hotRadius,
  );
  dome.addColorStop(0, PAL.radarCore);
  dome.addColorStop(0.42, PAL.radarGlow);
  dome.addColorStop(0.82, PAL.radarDish);
  dome.addColorStop(1, PAL.radarDeep);
  ctx.fillStyle = dome;
  circlePath(ctx, dx, dy, emitterCore.hotRadius);
  ctx.fill();
  circlePath(ctx, dx, dy, emitterCore.hotRadius);
  ctx.strokeStyle = rgba(PAL.seam, 0.7);
  ctx.lineWidth = 0.55;
  ctx.stroke();
  circlePath(ctx, dx, dy, emitterCore.coreDotRadius);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(dx, dy, emitterCore.hotRadius * 0.76, -146 * DEG, -76 * DEG);
  ctx.strokeStyle = rgba('#FFFFFF', 0.82);
  ctx.lineWidth = 0.5;
  ctx.lineCap = 'round';
  ctx.stroke();

  // 状态指示灯（电波青）
  paintGlow(ctx, statusLed.x, statusLed.y, statusLed.radius * 3.2, PAL.radarGlow, 0.8 * glow);
  circlePath(ctx, statusLed.x, statusLed.y, statusLed.radius + 0.34);
  ctx.fillStyle = PAL.structure;
  ctx.fill();
  ctx.strokeStyle = PAL.seam;
  ctx.lineWidth = 0.5;
  ctx.stroke();
  const led = ctx.createRadialGradient(
    statusLed.x - statusLed.radius * 0.25,
    statusLed.y - statusLed.radius * 0.25,
    0.05,
    statusLed.x,
    statusLed.y,
    statusLed.radius,
  );
  led.addColorStop(0, PAL.radarCore);
  led.addColorStop(0.55, PAL.radarGlow);
  led.addColorStop(1, PAL.radarDish);
  ctx.fillStyle = led;
  circlePath(ctx, statusLed.x, statusLed.y, statusLed.radius);
  ctx.fill();
}

/* ───────────────────────── 绘制入口 ───────────────────────── */

export interface DetectorPaintOptions {
  /** 锚点（安装中心）在目标画布上的像素 X；缺省 = 母版锚点 × scale */
  centerX?: number;
  /** 锚点（安装中心）在目标画布上的像素 Y */
  centerY?: number;
  /** 缩放：1 = 64 母版像素，4 = 256 像素 */
  scale?: number;
  /** 绕锚点旋转的弧度；0 表示探测正前方朝 +X */
  rotation?: number;
  /** 发光强度 0–1（默认 1）：镜头 / 光环 / 状态灯辉光倍率 */
  glow?: number;
  /** 是否绘制柔和地面投影（默认 true） */
  shadow?: boolean;
}

export type DetectorRenderOptions = Omit<DetectorPaintOptions, 'centerX' | 'centerY' | 'scale'> & {
  /** 输出正方形画布边长（像素），默认 256 */
  pixelSize?: number;
};

/** 在给定 2D 上下文里绘制一具探测器（锚点 = 安装中心，+X 为探测正前方） */
export function paintDetector(
  ctx: CanvasRenderingContext2D,
  kind: DetectorArtKind,
  options: DetectorPaintOptions = {},
): void {
  const model = detectorArtModelOf(kind);
  const scale = options.scale ?? 1;
  const centerX = options.centerX ?? DETECTOR_ART_ANCHOR[0] * scale;
  const centerY = options.centerY ?? DETECTOR_ART_ANCHOR[1] * scale;
  const glow = clamp01(options.glow ?? 1);

  ctx.save();
  ctx.translate(centerX, centerY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;

  if (options.shadow !== false) paintGroundShadow(ctx, model.base);
  paintBase(ctx, model.base, model.accent);
  if (model.kind === 'infrared') paintInfraredBody(ctx, model, glow);
  else paintRadarBody(ctx, model, glow);
  ctx.restore();
}

/** 渲染一张透明底的探测器贴图（浏览器环境） */
export function renderDetectorCanvas(
  kind: DetectorArtKind,
  options: DetectorRenderOptions = {},
): HTMLCanvasElement {
  const { pixelSize = DETECTOR_ART_TEXTURE_SIZE, ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  paintDetector(ctx, kind, {
    ...paintOptions,
    centerX: pixelSize / 2,
    centerY: pixelSize / 2,
    scale: pixelSize / DETECTOR_ART_MASTER_SIZE,
  });
  return canvas;
}

export interface DetectorOnPlatformOptions {
  /** 底盘锚点（车体中心）在目标画布上的像素 X */
  centerX: number;
  centerY: number;
  /** 缩放：1 = 128 底盘母版像素（与 paintChassis / paintTurretPlatform 同一 scale） */
  scale?: number;
  /** 车体朝向旋转（弧度） */
  rotation?: number;
  /** 转动平台绕自身回转中心的旋转角（弧度）：探测器随转盘一起转 */
  platformRotation?: number;
  glow?: number;
  shadow?: boolean;
}

/**
 * 把探测器画到某底盘的转动平台上（安装位置见 detectorPlatformMount）：
 * 与 paintChassis / paintTurretPlatform 使用同一套 centerX / centerY / scale / rotation 坐标，
 * 探测器锚点位于转盘正前方盘缘，随 platformRotation 绕转盘中心一起回转。
 */
export function paintDetectorOnPlatform(
  ctx: CanvasRenderingContext2D,
  chassisId: ChassisId,
  kind: DetectorArtKind,
  options: DetectorOnPlatformOptions,
): void {
  const mount = detectorPlatformMount(chassisId);
  const scale = options.scale ?? 1;
  const hullRot = options.rotation ?? 0;
  const pr = options.platformRotation ?? 0;
  const [pcx, pcy] = mount.platformCenter;
  const ox = mount.offset[0] - pcx;
  const oy = mount.offset[1] - pcy;
  const c = Math.cos(pr);
  const s = Math.sin(pr);
  const ax = pcx + ox * c - oy * s;
  const ay = pcy + ox * s + oy * c;

  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  if (hullRot) ctx.rotate(hullRot);
  ctx.scale(scale, scale);
  paintDetector(ctx, kind, {
    centerX: ax,
    centerY: ay,
    scale: 1,
    rotation: pr,
    glow: options.glow,
    shadow: options.shadow,
  });
  ctx.restore();
}

/** 转盘局部坐标点（相对转盘中心，母版 px）→ 贴图 / 画布坐标（便于预览标注） */
export function platformPointToWorld(
  chassisId: ChassisId,
  local: DetectorVec2,
  platformRotation: number,
): DetectorVec2 {
  const mount = detectorPlatformMount(chassisId);
  const c = Math.cos(platformRotation);
  const s = Math.sin(platformRotation);
  return [
    mount.platformCenter[0] + local[0] * c - local[1] * s,
    mount.platformCenter[1] + local[0] * s + local[1] * c,
  ];
}

