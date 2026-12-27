/**
 * 车库出战终端程序化绘制层（Canvas 2D，零美术资源、零音频）
 *
 * 三个绘制入口：
 * - paintGarageBackdrop：选择面板背景
 *   （暗色机械底 + 工程网格 + 雷达扫描 + 漂浮尘埃 + 全息扫描带）；
 * - paintGarageCardFx：单张坦克卡片背景
 *   （蓝图网格 + 扫描线 + 四角固定框 + 选中虚线框）；
 * - paintGarageLockFx：确认出击后的全屏锁定过场
 *   （目标框收束 + 旋转刻度环 + 扫描线 + 火花 + 闪光）。
 *
 * 只引用 ./garageArtModel 的纯数据，不触碰游戏逻辑 / DOM 结构 / 音频。
 */

import {
  GARAGE_ART_MODEL,
  GARAGE_ART_PALETTE,
  garageArtClamp01,
  garageArtDustMotes,
  garageArtHash,
  garageArtLockStages,
  garageArtRgba,
  garageArtScanState,
} from './garageArtModel';

const TAU = Math.PI * 2;
const P = GARAGE_ART_PALETTE;

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function paintRadialGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
): void {
  if (radius <= 0 || alpha <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, garageArtRgba(color, alpha));
  gradient.addColorStop(0.5, garageArtRgba(color, alpha * 0.3));
  gradient.addColorStop(1, garageArtRgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

/** 背景：面板内部的装甲调度终端 */
export function paintGarageBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
): void {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const t = Number.isFinite(time) ? time : 0;
  ctx.clearRect(0, 0, w, h);

  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, garageArtRgba(P.panelHi, 0.24));
  base.addColorStop(0.52, garageArtRgba(P.panel, 0.12));
  base.addColorStop(1, garageArtRgba(P.void, 0.3));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // 工程网格：细线为主，靠近中心稍亮
  const step = GARAGE_ART_MODEL.gridStep;
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += step) {
    ctx.strokeStyle = garageArtRgba(P.grid, x % (step * 3) === 0 ? 0.12 : 0.065);
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.strokeStyle = garageArtRgba(P.grid, y % (step * 3) === 0 ? 0.1 : 0.055);
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }

  // 雷达：以面板中心为圆心的刻度环与旋转扫描扇面
  const cx = w * 0.5;
  const cy = h * 0.42;
  const radius = Math.min(w, h) * 0.43;
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 1; i <= GARAGE_ART_MODEL.radarRingCount; i += 1) {
    const ringRadius = (radius * i) / GARAGE_ART_MODEL.radarRingCount;
    ctx.strokeStyle = garageArtRgba(P.cyan, 0.085 + i * 0.018);
    ctx.lineWidth = 1;
    ctx.setLineDash(i === GARAGE_ART_MODEL.radarRingCount ? [4, 10] : [2, 9]);
    ctx.beginPath();
    ctx.arc(0, 0, ringRadius, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = garageArtRgba(P.cyan, 0.075);
  ctx.beginPath();
  ctx.moveTo(-radius, 0);
  ctx.lineTo(radius, 0);
  ctx.moveTo(0, -radius);
  ctx.lineTo(0, radius);
  ctx.stroke();

  const sweepAngle = t * GARAGE_ART_MODEL.radarSpeed;
  const sweep = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  sweep.addColorStop(0, garageArtRgba(P.cyan, 0));
  sweep.addColorStop(0.35, garageArtRgba(P.cyan, 0.018));
  sweep.addColorStop(1, garageArtRgba(P.cyanHi, 0.09));
  ctx.fillStyle = sweep;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, radius, sweepAngle - 0.52, sweepAngle);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 漂浮尘埃：轻微上升，增加车库空气感
  for (const mote of garageArtDustMotes(w, h, t)) {
    ctx.fillStyle = garageArtRgba(P.cyanHi, mote.alpha * 0.55);
    ctx.beginPath();
    ctx.arc(mote.x, mote.y, mote.size, 0, TAU);
    ctx.fill();
  }

  // 全息水平扫描带：从顶到底循环扫过
  const scan = garageArtScanState(t, GARAGE_ART_MODEL.scanPeriod, GARAGE_ART_MODEL.scanSweep);
  if (scan.alpha > 0.01) {
    const scanY = scan.progress * h;
    const band = ctx.createLinearGradient(0, scanY - 46, 0, scanY + 46);
    band.addColorStop(0, garageArtRgba(P.cyan, 0));
    band.addColorStop(0.46, garageArtRgba(P.cyan, 0.075 * scan.alpha));
    band.addColorStop(0.5, garageArtRgba(P.cyanHi, 0.16 * scan.alpha));
    band.addColorStop(0.54, garageArtRgba(P.cyan, 0.075 * scan.alpha));
    band.addColorStop(1, garageArtRgba(P.cyan, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, scanY - 46, w, 92);
    ctx.strokeStyle = garageArtRgba(P.cyanHi, 0.17 * scan.alpha);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, scanY);
    ctx.lineTo(w, scanY);
    ctx.stroke();
  }

  // 面板四角的机械固定框
  const inset = 14;
  const len = 26;
  ctx.strokeStyle = garageArtRgba(P.cyan, 0.16);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(inset, inset + len);
  ctx.lineTo(inset, inset);
  ctx.lineTo(inset + len, inset);
  ctx.moveTo(w - inset - len, inset);
  ctx.lineTo(w - inset, inset);
  ctx.lineTo(w - inset, inset + len);
  ctx.moveTo(inset, h - inset - len);
  ctx.lineTo(inset, h - inset);
  ctx.lineTo(inset + len, h - inset);
  ctx.moveTo(w - inset - len, h - inset);
  ctx.lineTo(w - inset, h - inset);
  ctx.lineTo(w - inset, h - inset - len);
  ctx.stroke();

  // 暗角：让中心信息更聚焦
  const vignette = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.15, cx, cy, Math.max(w, h) * 0.78);
  vignette.addColorStop(0, 'rgba(2, 6, 12, 0)');
  vignette.addColorStop(1, 'rgba(2, 6, 12, 0.46)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}

export interface GarageCardFxOptions {
  readonly width: number;
  readonly height: number;
  readonly time: number;
  /** 车位类别识别色 */
  readonly accent: string;
  /** 是否选中 */
  readonly selected: boolean;
  /** 是否悬停 */
  readonly hovered?: boolean;
  /** 固定相位种子，避免 6 张卡片扫描同步 */
  readonly seed: number;
}

/** 卡片：全息蓝图框 / 扫描线 / 四角固定框 / 选中虚线框 */
export function paintGarageCardFx(ctx: CanvasRenderingContext2D, options: GarageCardFxOptions): void {
  const w = Math.max(1, options.width);
  const h = Math.max(1, options.height);
  const t = Number.isFinite(options.time) ? options.time : 0;
  const accent = options.accent;
  const selected = options.selected;
  const hovered = options.hovered === true;
  ctx.clearRect(0, 0, w, h);

  // 底部类别色微光
  const bottomGlow = ctx.createLinearGradient(0, h * 0.35, 0, h);
  bottomGlow.addColorStop(0, garageArtRgba(accent, 0));
  bottomGlow.addColorStop(1, garageArtRgba(accent, selected ? 0.15 : hovered ? 0.09 : 0.045));
  ctx.fillStyle = bottomGlow;
  ctx.fillRect(0, h * 0.35, w, h * 0.65);

  // 蓝图网格
  const step = GARAGE_ART_MODEL.cardGridStep;
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += step) {
    ctx.strokeStyle = garageArtRgba(P.grid, selected ? 0.1 : 0.055);
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.strokeStyle = garageArtRgba(P.grid, selected ? 0.09 : 0.048);
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }

  // 斜向技术线
  ctx.strokeStyle = garageArtRgba(P.cyan, selected ? 0.055 : 0.025);
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(w * 0.42, h * 0.36);
  ctx.moveTo(w, 0);
  ctx.lineTo(w * 0.58, h * 0.64);
  ctx.stroke();

  // 扫描线：每张卡片不同相位
  const scan = garageArtScanState(
    t + options.seed * 0.013,
    GARAGE_ART_MODEL.cardScanPeriod,
    GARAGE_ART_MODEL.cardScanSweep,
  );
  if (scan.alpha > 0.01) {
    const scanY = scan.progress * h;
    const band = ctx.createLinearGradient(0, scanY - 20, 0, scanY + 20);
    band.addColorStop(0, garageArtRgba(accent, 0));
    band.addColorStop(0.5, garageArtRgba(accent, (selected ? 0.13 : 0.08) * scan.alpha));
    band.addColorStop(1, garageArtRgba(accent, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, scanY - 20, w, 40);
    ctx.strokeStyle = garageArtRgba(accent, (selected ? 0.38 : 0.22) * scan.alpha);
    ctx.beginPath();
    ctx.moveTo(0, scanY);
    ctx.lineTo(w, scanY);
    ctx.stroke();
  }

  // 四角固定框
  const inset = 8;
  const len = selected ? 16 : 12;
  ctx.strokeStyle = garageArtRgba(accent, selected ? 0.95 : hovered ? 0.55 : 0.28);
  ctx.lineWidth = selected ? 1.8 : 1.2;
  ctx.beginPath();
  ctx.moveTo(inset, inset + len);
  ctx.lineTo(inset, inset);
  ctx.lineTo(inset + len, inset);
  ctx.moveTo(w - inset - len, inset);
  ctx.lineTo(w - inset, inset);
  ctx.lineTo(w - inset, inset + len);
  ctx.moveTo(inset, h - inset - len);
  ctx.lineTo(inset, h - inset);
  ctx.lineTo(inset + len, h - inset);
  ctx.moveTo(w - inset - len, h - inset);
  ctx.lineTo(w - inset, h - inset);
  ctx.lineTo(w - inset, h - inset - len);
  ctx.stroke();

  // 选中：虚线选区 + 中心微光
  if (selected) {
    ctx.save();
    ctx.strokeStyle = garageArtRgba(accent, 0.34);
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -t * 18;
    roundRectPath(ctx, 4.5, 4.5, w - 9, h - 9, 10);
    ctx.stroke();
    ctx.restore();
    paintRadialGlow(ctx, w / 2, h * 0.62, w * 0.55, accent, 0.14);
  }
}

/** 锁定过场：全屏目标框收束 + 旋转刻度环 + 扫描线 + 火花 + 闪光 */
export function paintGarageLockFx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number,
  accent: string,
): void {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const stages = garageArtLockStages(progress);
  const cx = w / 2;
  const cy = h / 2;
  const min = Math.min(w, h);
  ctx.clearRect(0, 0, w, h);

  // 暗化底：锁定时压暗战场画面
  ctx.fillStyle = `rgba(2, 6, 13, ${0.38 + stages.progress * 0.3})`;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalCompositeOperation = 'lighter';

  // 旋转刻度环
  for (let i = 0; i < GARAGE_ART_MODEL.lockRingCount; i += 1) {
    const ringRadius = min * (0.14 + i * 0.055) * (0.78 + stages.ringExpand * 0.38);
    ctx.strokeStyle = garageArtRgba(i === 0 ? accent : P.cyanHi, 0.26 - i * 0.055);
    ctx.lineWidth = i === 0 ? 1.6 : 1;
    ctx.setLineDash(i === 1 ? [3, 9] : []);
    ctx.lineDashOffset = (i % 2 === 0 ? 1 : -1) * stages.progress * 52;
    ctx.beginPath();
    ctx.arc(0, 0, ringRadius, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  // 目标框
  const boxW = min * 0.34 * stages.boxScale;
  const boxH = min * 0.2 * stages.boxScale;
  const left = cx - boxW / 2;
  const top = cy - boxH / 2;
  const bracket = Math.min(22, boxW * 0.08);
  ctx.save();
  ctx.strokeStyle = garageArtRgba(P.cyanHi, 0.42 * stages.bracketAlpha);
  ctx.lineWidth = 1;
  roundRectPath(ctx, left, top, boxW, boxH, 8);
  ctx.stroke();
  ctx.strokeStyle = garageArtRgba(accent, 0.9 * stages.bracketAlpha);
  ctx.lineWidth = 2;
  ctx.beginPath();
  // 左上
  ctx.moveTo(left, top + bracket);
  ctx.lineTo(left, top);
  ctx.lineTo(left + bracket, top);
  // 右上
  ctx.moveTo(left + boxW - bracket, top);
  ctx.lineTo(left + boxW, top);
  ctx.lineTo(left + boxW, top + bracket);
  // 左下
  ctx.moveTo(left, top + boxH - bracket);
  ctx.lineTo(left, top + boxH);
  ctx.lineTo(left + bracket, top + boxH);
  // 右下
  ctx.moveTo(left + boxW - bracket, top + boxH);
  ctx.lineTo(left + boxW, top + boxH);
  ctx.lineTo(left + boxW, top + boxH - bracket);
  ctx.stroke();

  // 框内扫描线
  if (stages.scanProgress > 0 && stages.scanProgress < 1) {
    const scanY = top + boxH * stages.scanProgress;
    const band = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 26);
    band.addColorStop(0, garageArtRgba(accent, 0));
    band.addColorStop(0.5, garageArtRgba(accent, 0.2));
    band.addColorStop(1, garageArtRgba(accent, 0));
    ctx.fillStyle = band;
    ctx.fillRect(left, scanY - 26, boxW, 52);
    ctx.strokeStyle = garageArtRgba(P.white, 0.65);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, scanY);
    ctx.lineTo(left + boxW, scanY);
    ctx.stroke();
  }
  ctx.restore();

  // 火花：从目标框外缘向外喷出
  if (stages.sparkAlpha > 0.01) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < GARAGE_ART_MODEL.lockSparkCount; i += 1) {
      const h1 = garageArtHash(i + 5, 17);
      const h2 = garageArtHash(i + 73, 29);
      const angle = (i / GARAGE_ART_MODEL.lockSparkCount) * TAU + stages.progress * 0.8;
      const distance = min * (0.18 + h1 * 0.22) * (0.35 + stages.ringExpand * 0.65);
      const x = cx + Math.cos(angle) * distance;
      const y = cy + Math.sin(angle) * distance * 0.62;
      const alpha = stages.sparkAlpha * (0.45 + h2 * 0.55);
      ctx.strokeStyle = garageArtRgba(i % 3 === 0 ? P.white : accent, alpha);
      ctx.lineWidth = 1 + h1 * 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * distance * 0.62, cy + Math.sin(angle) * distance * 0.62 * 0.62);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 末段闪光
  if (stages.flashAlpha > 0.01) {
    paintRadialGlow(ctx, cx, cy, min * 0.55, P.cyanHi, stages.flashAlpha);
    ctx.fillStyle = `rgba(255, 255, 255, ${stages.flashAlpha * 0.28})`;
    ctx.fillRect(0, 0, w, h);
  }
}

/** 兼容别名：调用方只关心“有没有锁定特效”时可用 */
export function garageArtLockProgress(elapsedSeconds: number): number {
  return garageArtClamp01(elapsedSeconds / GARAGE_ART_MODEL.lockDuration);
}