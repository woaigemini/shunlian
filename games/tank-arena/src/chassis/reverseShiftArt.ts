/**
 * 反向换挡顿挫的车辆美术表现（无音效）
 *
 * 【设计目标】
 * 只做「轻微可感知」的整车反馈，不改变任何驾驶判定：
 * - brake 阶段（增强制动中）：车体沿原行驶方向短促前冲，并沿车体纵轴轻微压缩，表现惯性点头；
 * - pause 阶段（停稳等待传动接合）：车体向新方向轻微回弹，把「挂挡」的一拍做出来；
 * - 两侧履带下方扬起低透明度尘雾，制动开始时最浓、随顿挫结束淡出。
 *
 * 所有表现量都由 ReverseShiftState 的 phase / elapsed / command 与车体朝向确定，
 * 不引入随机数与额外状态，保证逐帧稳定、可单元测试。
 */

export interface ReverseShiftVisualInput {
  /** brake = 增强制动中；pause = 已停稳等待接合 */
  phase: 'brake' | 'pause';
  /** 本段顿挫已持续秒数 */
  elapsed: number;
  /** 换向后的给油方向：+1 前进 / -1 倒车（原行驶方向为 -command） */
  command: 1 | -1;
}

export interface ReverseShiftVisual {
  /** 整车世界像素偏移 X（画布坐标） */
  offsetX: number;
  /** 整车世界像素偏移 Y（画布坐标） */
  offsetY: number;
  /** 绕车体中心的轻微摇摆角（rad） */
  roll: number;
  /** 车体沿自身纵轴的压缩比例（1 = 无压缩） */
  squash: number;
  /** 扬尘强度 0–1（0 = 不绘制） */
  dust: number;
  /** 原行驶方向（尘土朝其反方向扬起） */
  travelDir: 1 | -1;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** 根据当前顿挫状态解析整车变换；不在顿挫中时返回 null */
export function resolveReverseShiftVisual(
  input: ReverseShiftVisualInput | null | undefined,
  hullAngle: number,
  cellPx: number,
): ReverseShiftVisual | null {
  if (!input) return null;
  const cell = Number.isFinite(cellPx) ? Math.max(1, cellPx) : 32;
  const elapsed = Math.max(0, Number.isFinite(input.elapsed) ? input.elapsed : 0);
  const brake = input.phase === 'brake';
  const duration = brake ? 0.16 : 0.12;
  const t = clamp01(elapsed / duration);
  const wave = Math.sin(Math.PI * t);
  if (t >= 1 && !brake && elapsed > 0) return null;

  // 制动阶段保留原行驶方向的惯性前冲；停稳阶段向新方向回弹
  const dir = brake ? -input.command : input.command;
  const amp = cell * (brake ? 0.055 : 0.032);
  const local = dir * amp * wave;
  return {
    offsetX: Math.cos(hullAngle) * local,
    offsetY: Math.sin(hullAngle) * local,
    roll: -dir * (brake ? 0.008 : 0.004) * wave,
    squash: 1 - (brake ? 0.015 : 0.006) * wave,
    dust: brake ? Math.max(0, 1 - elapsed / 0.24) : Math.max(0, 1 - elapsed / 0.16) * 0.4,
    travelDir: input.command === 1 ? -1 : 1,
  };
}

export interface ReverseShiftDustPaintOptions {
  /** 车体中心世界像素 X */
  centerX: number;
  /** 车体中心世界像素 Y */
  centerY: number;
  /** 车体朝向（rad） */
  hullAngle: number;
  /** 原行驶方向：+1 前 / -1 后（尘土朝其反方向扬起） */
  travelDir: 1 | -1;
  /** 强度 0–1（通常取 ReverseShiftVisual.dust） */
  strength: number;
  /** 每格像素（与车体绘制同一尺度） */
  cellPx: number;
}

/** 反向换挡瞬间：两侧履带下方扬起的低透明度尘雾（画在车体之下，不影响辨识） */
export function paintReverseShiftDust(
  ctx: CanvasRenderingContext2D,
  options: ReverseShiftDustPaintOptions,
): void {
  const strength = clamp01(options.strength);
  if (strength <= 0.01) return;
  const cell = Number.isFinite(options.cellPx) ? Math.max(1, options.cellPx) : 32;
  const travel = options.travelDir;

  ctx.save();
  ctx.translate(options.centerX, options.centerY);
  ctx.rotate(options.hullAngle);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i += 1) {
      const u = i / 2;
      // 尘团贴着履带向后（原行驶方向的反侧）铺开，越远越淡越小
      const x = -travel * (0.18 + u * 0.5) * cell;
      const y = side * (0.42 + (i % 2) * 0.05) * cell;
      const radius = (0.16 + u * 0.07 + (1 - strength) * 0.08) * cell;
      const alpha = strength * (0.14 - u * 0.035);
      if (alpha <= 0.005) continue;
      ctx.beginPath();
      ctx.ellipse(x, y, radius * 1.25, radius * 0.72, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(196, 188, 170, ${alpha.toFixed(3)})`;
      ctx.fill();
    }
  }
  ctx.restore();
}