/**
 * 换弹反馈美术层（纯 Canvas 程序化绘制，零美术资源、零音频）
 *
 * 只做“稍微能感觉出来”的轻量视觉：
 * - paintReloadWheel：屏幕空间鼠标处的换弹转圈 —— 深色金属底片 + 渐变进度弧 +
 *   棘轮齿 + 环心黄铜弹壳与剩余秒数；换弹开始弹入、完成扩散；
 * - paintReloadSmoke：世界空间炮塔换弹时的一小股枪烟（径向渐变，淡入淡出）。
 *
 * 本文件不引用任何游戏逻辑模块，所有坐标与尺寸由调用方以像素传入。
 */

export interface ReloadWheelPaintOptions {
  /** 屏幕像素坐标（鼠标位置） */
  x: number;
  y: number;
  /** 装填进度 0–1 */
  progress: number;
  /** 剩余秒数（环心读数） */
  remain: number;
  /** 全局动画时间（秒） */
  time: number;
  /** 换弹开始弹入强度 0–1（1 = 刚触发） */
  pop: number;
  /** 换弹完成扩散进度 0–1；< 0 或 >= 1 表示不画 */
  done: number;
  /** 是否绘制转圈本体（false 时只画完成扩散） */
  wheel?: boolean;
  /** 主色（默认琥珀） */
  accent?: string;
}

export interface ReloadSmokePaintOptions {
  /** 世界→屏幕后的像素坐标（炮塔附近） */
  x: number;
  y: number;
  /** 0–1 生命周期进度 */
  progress: number;
  /** 固定种子（决定烟团形状，不依赖随机数） */
  seed: number;
}

const TAU = Math.PI * 2;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/** 屏幕空间：鼠标位置换弹转圈（含换弹开始的弹入与完成的金属扩散） */
export function paintReloadWheel(ctx: CanvasRenderingContext2D, o: ReloadWheelPaintOptions): void {
  const accent = o.accent ?? '#fbbf24';
  const x = o.x;
  const y = o.y;
  const pop = clamp01(o.pop);

  ctx.save();

  // 1) 换弹完成：双层扩散环 + 6 颗向外飞散的小火星（上膛落点）
  if (o.done >= 0 && o.done < 1) {
    const t = clamp01(o.done);
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.strokeStyle = '#fef3c7';
    ctx.lineWidth = 2.2 * (1 - t) + 0.5;
    ctx.beginPath();
    ctx.arc(x, y, 16 + 16 * t, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = (1 - t) * 0.55;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, 16 + 26 * t, 0, TAU);
    ctx.stroke();
    for (let i = 0; i < 6; i += 1) {
      const a = -Math.PI / 2 + (i / 6) * TAU + 0.35;
      const r = 18 + 20 * t;
      ctx.globalAlpha = (1 - t) * 0.8;
      ctx.fillStyle = i % 2 === 0 ? '#fde68a' : '#fbbf24';
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, 1.7 * (1 - t) + 0.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  if (!o.wheel) {
    ctx.restore();
    return;
  }

  const p = clamp01(o.progress);
  const radius = 16 * (1 + 0.3 * pop * pop);

  // 2) 深色金属底片（确保在亮地形 / 炮火上也清晰可读）
  ctx.beginPath();
  ctx.arc(x, y, radius + 4, 0, TAU);
  ctx.fillStyle = 'rgba(4, 9, 16, 0.66)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.28)';
  ctx.stroke();

  // 3) 金属外环 + 棘轮齿：每 1/4 装填跳一齿，转圈带机械顿挫
  ctx.beginPath();
  ctx.arc(x, y, radius + 2.5, 0, TAU);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  const stage = Math.floor(p * 4);
  const spin = o.time * 0.5 + stage * (Math.PI / 8);
  for (let i = 0; i < 8; i += 1) {
    const a = spin + (i * TAU) / 8;
    const major = i % 2 === 0;
    const r0 = radius + 4;
    const r1 = radius + (major ? 8 : 6);
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
    ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    ctx.strokeStyle = major ? 'rgba(253, 224, 71, 0.75)' : 'rgba(148, 163, 184, 0.4)';
    ctx.lineWidth = major ? 1.5 : 1;
    ctx.stroke();
  }

  // 4) 底弧与进度弧（发光渐变，从顶部顺时针增长）
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.18)';
  ctx.lineWidth = 4;
  ctx.stroke();
  if (p > 0.002) {
    ctx.save();
    ctx.shadowColor = 'rgba(251, 191, 36, 0.85)';
    ctx.shadowBlur = 7;
    ctx.beginPath();
    ctx.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + TAU * p);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
    // 弧头亮点
    const head = -Math.PI / 2 + TAU * p;
    ctx.beginPath();
    ctx.arc(x + Math.cos(head) * radius, y + Math.sin(head) * radius, 2.2, 0, TAU);
    ctx.fillStyle = '#fffbeb';
    ctx.fill();
  }

  // 5) 环心：黄铜弹壳 + 剩余秒数（轻微上下浮动，纯美术点缀）
  const bob = Math.sin(o.time * 6) * 0.8;
  ctx.save();
  ctx.translate(x, y - 6 + bob);
  ctx.rotate(-0.35);
  ctx.fillStyle = '#d8ae54';
  ctx.fillRect(-1.2, -3.2, 2.4, 5.6);
  ctx.fillStyle = '#9e7a32';
  ctx.fillRect(-1.5, 1.4, 3, 1.1);
  ctx.fillStyle = 'rgba(255, 246, 204, 0.75)';
  ctx.fillRect(-0.8, -2.6, 0.9, 3.6);
  ctx.restore();
  ctx.fillStyle = '#fde68a';
  ctx.font = 'bold 9px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(o.remain >= 1 ? o.remain.toFixed(1) : o.remain.toFixed(2), x, y + 6);

  ctx.restore();
}

/** 世界空间：炮塔换弹时冒出的一小股枪烟（淡灰，向上飘散后消失） */
export function paintReloadSmoke(ctx: CanvasRenderingContext2D, o: ReloadSmokePaintOptions): void {
  const t = clamp01(o.progress);
  const alpha = Math.sin(Math.PI * t) * 0.32;
  if (alpha <= 0.004) return;
  const side = (((o.seed * 37) % 13) / 13 - 0.5) * 2;
  const rise = 2 + t * 15;
  ctx.save();
  for (let i = 0; i < 3; i += 1) {
    const k = i / 3;
    const r = 3 + t * (7 + i * 2.2);
    const cx = o.x + side * (4 + i * 2.2) * t + Math.sin((o.seed + i) * 3.1) * 1.2;
    const cy = o.y - rise * (0.55 + k * 0.5);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(203, 213, 225, ${(alpha * (0.62 - k * 0.16)).toFixed(3)})`);
    g.addColorStop(0.55, `rgba(148, 163, 184, ${(alpha * 0.32).toFixed(3)})`);
    g.addColorStop(1, 'rgba(148, 163, 184, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}