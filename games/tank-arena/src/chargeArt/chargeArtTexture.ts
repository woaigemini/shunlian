/**
 * 炮台蓄力程序化绘制层（Canvas 2D，零美术资源、零音频）
 *
 * 沿用现有「精密沙盘」视觉语言：
 * - 实色机械盘 + 深接缝 + 陶瓷灰高光 + 黄铜弹壳点缀；
 * - 发光只用于炮口热流、蓄力核心、释放火光与飞行弹体光环；
 * - 三种弹种（pellet / salvo / ap）使用不同半径、扇形与火花密度，
 *   但均为常规炮弹装药表现，不使用激光 / 电磁等专属炮台语言。
 *
 * 提供 4 个绘制入口：
 * - paintChargeMuzzleAura：世界空间炮口蓄力光球 / 压力环 / 汇聚黄铜粒子；
 * - paintChargeReleaseBurst：世界空间齐射释放的扇形火光 / 冲击环 / 火花 / 烟团；
 * - paintChargeShellAura：世界空间蓄力弹飞行光环（区分弹种重量感）；
 * - paintChargeWheel：屏幕空间鼠标位置蓄力 / 共享冷却 HUD 环。
 *
 * 只引用本目录 ./chargeArtModel，不触碰游戏逻辑 / 渲染层 / 音频。
 */

import {
  CHARGE_ART_MODEL,
  CHARGE_ART_PALETTE,
  chargeArtCooldownNeedle,
  chargeArtMotes,
  chargeArtProfile,
  chargeArtPulse,
  chargeArtShotsLabel,
  chargeArtSparks,
  type ChargeArtVisual,
} from './chargeArtModel';

const TAU = Math.PI * 2;
const P = CHARGE_ART_PALETTE;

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

function circlePath(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, radius), 0, TAU);
}

/** 径向光晕：核心高亮 → 弹种色 → 透明 */
function paintGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string,
  alpha: number,
  core: string = P.white,
): void {
  if (radius <= 0 || alpha <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(core, alpha));
  gradient.addColorStop(0.28, rgba(color, alpha * 0.82));
  gradient.addColorStop(0.7, rgba(color, alpha * 0.24));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  circlePath(ctx, x, y, radius);
  ctx.fill();
}

/** 四角星芒（蓄满 / 释放核心的高亮强调） */
function paintFourPointFlare(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
  alpha: number,
): void {
  if (size <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha *= clamp01(alpha);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size * 0.16, y - size * 0.16);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x + size * 0.16, y + size * 0.16);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size * 0.16, y + size * 0.16);
  ctx.lineTo(x - size, y);
  ctx.lineTo(x - size * 0.16, y - size * 0.16);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ───────────────────────── 世界空间：炮口蓄力光球 ───────────────────────── */

export interface ChargeMuzzleAuraOptions {
  /** 炮口世界坐标（已 × CELL，单位屏幕像素） */
  readonly x: number;
  readonly y: number;
  /** 炮管朝向（弧度） */
  readonly angle: number;
  /** 炮塔尺寸倍率（副炮 < 1） */
  readonly scale: number;
  /** 平台蓄力进度 0–1 */
  readonly progress: number;
  /** 全局时间（秒） */
  readonly time: number;
  /** 固定种子，保证同一炮塔每帧形态连续 */
  readonly seed: number;
  /** 武器识别色 */
  readonly accent: string;
  /** 蓄力弹种 */
  readonly visual: ChargeArtVisual;
  /** 是否已满蓄 */
  readonly ready: boolean;
}

/**
 * 炮口蓄力表现：
 * - 后方热流锥（向炮尾方向扩散的低透明渐变，表现装药压力）；
 * - 3 层旋转压力环 + 呼吸外晕；
 * - 黄铜粒子沿半径向炮口核心汇聚；
 * - 满蓄时四角星芒与金色脉冲环，提示「可松手」。
 */
export function paintChargeMuzzleAura(
  ctx: CanvasRenderingContext2D,
  options: ChargeMuzzleAuraOptions,
): void {
  const profile = chargeArtProfile(options.visual);
  const progress = clamp01(options.progress);
  const pulse = chargeArtPulse(options.time, options.seed);
  const scale = Math.max(0.1, options.scale);

  ctx.save();
  ctx.translate(options.x, options.y);
  ctx.rotate(options.angle);
  ctx.scale(scale, scale);

  // 1) 炮尾方向热流锥：从炮口向 -X 逐渐收束，只做极淡的氛围底
  const plumeLength = profile.ringRadius * (1.05 + progress * 0.65);
  const plume = ctx.createLinearGradient(-plumeLength, 0, 0, 0);
  plume.addColorStop(0, rgba(options.accent, 0));
  plume.addColorStop(0.55, rgba(options.accent, 0.045 + progress * 0.05));
  plume.addColorStop(1, rgba(options.accent, 0.16 + progress * 0.18));
  ctx.fillStyle = plume;
  ctx.beginPath();
  ctx.moveTo(-plumeLength, -profile.ringRadius * 0.36);
  ctx.lineTo(-profile.ringRadius * 0.18, -profile.coreRadius * 0.3);
  ctx.lineTo(-profile.ringRadius * 0.18, profile.coreRadius * 0.3);
  ctx.lineTo(-plumeLength, profile.ringRadius * 0.36);
  ctx.closePath();
  ctx.fill();

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // 2) 呼吸外晕
  paintGlow(
    ctx,
    0,
    0,
    profile.ringRadius * (0.92 + pulse * 0.16 * profile.pulseScale),
    options.accent,
    0.12 + progress * 0.24,
  );

  // 3) 三层旋转压力环：机械刻度感，越靠内越亮
  for (let i = 0; i < CHARGE_ART_MODEL.auraRingCount; i += 1) {
    const ringRadius = profile.ringRadius * (0.5 + i * 0.2) + Math.sin(options.time * 2.8 + i * 1.7) * 1.1;
    const start = -Math.PI * 0.55 + options.time * (0.28 + i * 0.16) + i * 0.9;
    const end = Math.PI * 0.55 + options.time * (0.28 + i * 0.16) + i * 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.1, ringRadius), start, end);
    ctx.strokeStyle =
      i === CHARGE_ART_MODEL.auraRingCount - 1
        ? rgba(options.accent, 0.32 + progress * 0.4)
        : rgba(P.mechanicalLight, 0.5 + progress * 0.25);
    ctx.lineWidth = 0.8 + i * 0.28;
    ctx.setLineDash(i === 0 ? [2.2, 3.6] : i === 1 ? [4, 3] : []);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // 4) 黄铜粒子向核心汇聚
  for (const mote of chargeArtMotes(options.visual, progress, options.time, options.seed)) {
    const mx = Math.cos(mote.angle) * mote.radius;
    const my = Math.sin(mote.angle) * mote.radius;
    ctx.fillStyle = mote.brass ? rgba(P.brass, mote.alpha) : rgba(options.accent, mote.alpha);
    circlePath(ctx, mx, my, mote.size);
    ctx.fill();
    if (mote.brass) {
      // 粒子拖尾：一小段沿径向朝内的亮线
      ctx.strokeStyle = rgba(P.highlight, mote.alpha * 0.5);
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(Math.cos(mote.angle) * (mote.radius - 2.6), Math.sin(mote.angle) * (mote.radius - 2.6));
      ctx.stroke();
    }
  }

  // 5) 炮口核心光球
  paintGlow(
    ctx,
    0,
    0,
    profile.coreRadius * (0.65 + progress * 0.62),
    options.accent,
    0.55 + progress * 0.35,
  );
  ctx.fillStyle = rgba(P.hot, 0.45 + progress * 0.45);
  circlePath(ctx, 0, 0, profile.coreRadius * 0.24);
  ctx.fill();

  // 6) 满蓄脉冲：金色外环 + 四角星芒
  if (options.ready) {
    const readyAlpha = 0.35 + pulse * 0.4;
    ctx.beginPath();
    ctx.arc(0, 0, profile.ringRadius * (1.02 + pulse * 0.12), 0, TAU);
    ctx.strokeStyle = rgba(P.gold, readyAlpha);
    ctx.lineWidth = 1.2 + pulse * 0.8;
    ctx.stroke();
    paintFourPointFlare(ctx, 0, 0, profile.ringRadius * (0.65 + pulse * 0.25), P.hot, 0.35 + pulse * 0.35);
  }

  ctx.restore();
  ctx.restore();
}

/* ───────────────────────── 世界空间：释放齐射爆闪 ───────────────────────── */

export interface ChargeReleaseBurstOptions {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly scale: number;
  /** 0（刚释放）→ 1（结束） */
  readonly progress: number;
  /** 本次齐射弹丸数（影响火花数量） */
  readonly shots: number;
  readonly visual: ChargeArtVisual;
  readonly accent: string;
  readonly seed: number;
}

/**
 * 蓄力齐射释放：
 * - 炮尾方向 3 团枪烟（普通混合，压低透明度）；
 * - 炮口扇形火光（白热核心 → 弹种色 → 透明）；
 * - 2 层扩张冲击环 + 扇形火花；
 * - ap 弹种额外增加重弹核心与更硬的冲击边。
 */
export function paintChargeReleaseBurst(
  ctx: CanvasRenderingContext2D,
  options: ChargeReleaseBurstOptions,
): void {
  const profile = chargeArtProfile(options.visual);
  const progress = clamp01(options.progress);
  const ease = 1 - Math.pow(1 - progress, 2.3);
  const fade = Math.max(0, 1 - progress);
  const scale = Math.max(0.1, options.scale);

  ctx.save();
  ctx.translate(options.x, options.y);
  ctx.rotate(options.angle);
  ctx.scale(scale, scale);

  // 1) 枪烟：炮口后方三团灰烟，扩散并淡出
  for (let i = 0; i < 3; i += 1) {
    const smokeX = -profile.ringRadius * (0.45 + ease * (0.6 + i * 0.38));
    const smokeY = (i - 1) * profile.ringRadius * 0.22 + Math.sin(options.seed + i * 2.1) * 2;
    const smokeRadius = profile.ringRadius * (0.28 + ease * (0.55 + i * 0.18));
    const alpha = fade * (0.18 - i * 0.035);
    if (alpha > 0.003) {
      const smoke = ctx.createRadialGradient(smokeX, smokeY, 0, smokeX, smokeY, smokeRadius);
      smoke.addColorStop(0, rgba(P.smoke, alpha));
      smoke.addColorStop(0.58, rgba(P.mechanicalLight, alpha * 0.55));
      smoke.addColorStop(1, rgba(P.mechanicalLight, 0));
      ctx.fillStyle = smoke;
      circlePath(ctx, smokeX, smokeY, smokeRadius);
      ctx.fill();
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // 2) 扇形火光：白热核心 → 弹种色 → 透明
  const flameLength = profile.burstRadius * (0.35 + ease * 1.08);
  const flame = ctx.createLinearGradient(0, 0, flameLength, 0);
  flame.addColorStop(0, rgba(P.white, 0.9 * fade));
  flame.addColorStop(0.18, rgba(P.hot, 0.72 * fade));
  flame.addColorStop(0.48, rgba(options.accent, 0.45 * fade));
  flame.addColorStop(1, rgba(options.accent, 0));
  ctx.fillStyle = flame;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(-profile.flashArc) * flameLength, Math.sin(-profile.flashArc) * flameLength);
  ctx.lineTo(Math.cos(profile.flashArc) * flameLength, Math.sin(profile.flashArc) * flameLength);
  ctx.closePath();
  ctx.fill();

  // 内层更亮更窄的火舌
  const innerLength = flameLength * (0.62 + (options.visual === 'ap' ? 0.12 : 0));
  const inner = ctx.createLinearGradient(0, 0, innerLength, 0);
  inner.addColorStop(0, rgba(P.white, 0.88 * fade));
  inner.addColorStop(0.32, rgba(options.accent, 0.6 * fade));
  inner.addColorStop(1, rgba(options.accent, 0));
  ctx.fillStyle = inner;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(-profile.flashArc * 0.4) * innerLength, Math.sin(-profile.flashArc * 0.4) * innerLength);
  ctx.lineTo(Math.cos(profile.flashArc * 0.4) * innerLength, Math.sin(profile.flashArc * 0.4) * innerLength);
  ctx.closePath();
  ctx.fill();

  // 3) 扩张冲击环：黄铜外环 + 弹种色内环
  for (let i = 0; i < 2; i += 1) {
    const radius = profile.ringRadius * (0.35 + ease * (1.35 + i * 0.55));
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(0.1, radius), -profile.flashArc * 1.15, profile.flashArc * 1.15);
    ctx.strokeStyle = i === 0 ? rgba(P.brass, 0.7 * fade) : rgba(options.accent, 0.55 * fade);
    ctx.lineWidth = (options.visual === 'ap' ? 2.2 : 1.4) * (1 - progress * 0.55);
    ctx.stroke();
  }

  // 4) 扇形火花：由确定性模型给出
  for (const spark of chargeArtSparks(options.visual, options.shots, options.seed)) {
    const distance = 3 + ease * spark.distance;
    const tail = Math.max(1.5, distance * 0.32);
    const sparkColor =
      spark.tone === 'hot'
        ? rgba(P.hot, 0.85 * fade)
        : spark.tone === 'brass'
          ? rgba(P.brass, 0.7 * fade)
          : rgba(options.accent, 0.75 * fade);
    ctx.strokeStyle = sparkColor;
    ctx.lineWidth = Math.max(0.35, spark.width * (1 - progress * 0.55));
    ctx.beginPath();
    ctx.moveTo(
      Math.cos(spark.angle) * Math.max(0.5, distance - tail),
      Math.sin(spark.angle) * Math.max(0.5, distance - tail),
    );
    ctx.lineTo(Math.cos(spark.angle) * distance, Math.sin(spark.angle) * distance);
    ctx.stroke();
  }

  // 5) 核心闪光 / 重弹额外核心
  const coreRadius = profile.coreRadius * (1.1 + ease * 1.5) * (options.visual === 'ap' ? 1.18 : 1);
  paintGlow(ctx, 0, 0, coreRadius, options.accent, 0.75 * fade);
  paintFourPointFlare(ctx, 0, 0, profile.ringRadius * (0.9 + ease * 0.8), P.hot, 0.35 * fade);

  ctx.restore();
  ctx.restore();
}

/* ───────────────────────── 世界空间：蓄力弹飞行光环 ───────────────────────── */

export interface ChargeShellAuraOptions {
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  /** 与 paintProjectileFlight 的 scale 同口径，保证光环贴合弹体 */
  readonly scale: number;
  readonly time: number;
  readonly seed: number;
  readonly accent: string;
  readonly visual: ChargeArtVisual;
}

/** 蓄力弹体光环：弹种色径向光 + 后向双拖尾 + 白热核心；不改变弹体碰撞与贴图 */
export function paintChargeShellAura(
  ctx: CanvasRenderingContext2D,
  options: ChargeShellAuraOptions,
): void {
  const profile = chargeArtProfile(options.visual);
  const pulse = chargeArtPulse(options.time, options.seed);
  const scale = Math.max(0.05, options.scale);

  ctx.save();
  ctx.translate(options.x, options.y);
  ctx.rotate(options.angle);
  ctx.scale(scale, scale);
  ctx.globalCompositeOperation = 'lighter';

  paintGlow(ctx, 0, 0, profile.shellAuraRadius * (0.9 + pulse * 0.08), options.accent, 0.26);
  ctx.fillStyle = rgba(P.hot, 0.58);
  circlePath(ctx, 0, 0, profile.shellAuraRadius * 0.24);
  ctx.fill();

  // 后方双拖尾：斜向细线，随弹种重量感改变长度
  const trailLength =
    profile.shellAuraRadius * (options.visual === 'ap' ? 2.1 : options.visual === 'salvo' ? 1.7 : 1.25);
  for (let i = 0; i < 2; i += 1) {
    const offset = (i === 0 ? -1 : 1) * profile.shellAuraRadius * 0.18;
    ctx.strokeStyle = rgba(i === 0 ? P.brass : options.accent, 0.3 + pulse * 0.16);
    ctx.lineWidth = 0.8 + i * 0.35;
    ctx.beginPath();
    ctx.moveTo(-profile.shellAuraRadius * 0.4, offset);
    ctx.lineTo(-trailLength, offset * 1.7);
    ctx.stroke();
  }

  ctx.restore();
}

/* ───────────────────────── 屏幕空间：蓄力 HUD 环 ───────────────────────── */

export interface ChargeWheelOptions {
  readonly x: number;
  readonly y: number;
  readonly time: number;
  /** 平台是否正在蓄力 */
  readonly active: boolean;
  /** 是否满蓄 */
  readonly ready: boolean;
  /** 平台蓄力进度 0–1 */
  readonly progress: number;
  /** 共享冷却剩余秒数 */
  readonly cooldownRemain: number;
  /** 共享冷却恢复进度 0–1 */
  readonly cooldownProgress: number;
  /** 专属蓄力弹库当前 / 容量 */
  readonly ammo: number;
  readonly ammoMax: number;
  /** 本次齐射预计总弹丸数 */
  readonly shots: number;
  readonly accent: string;
  readonly visual: ChargeArtVisual;
}

/** 中心弹种小图标：pellet = 三弹丸；salvo = 三弹体；ap = 穿甲箭头 */
function paintChargeGlyph(
  ctx: CanvasRenderingContext2D,
  visual: ChargeArtVisual,
  accent: string,
  progress: number,
): void {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const alpha = 0.5 + progress * 0.5;
  ctx.fillStyle = rgba(accent, alpha);
  if (visual === 'pellet') {
    for (let i = 0; i < 3; i += 1) {
      const a = -Math.PI / 2 + (i - 1) * 0.7;
      circlePath(ctx, Math.cos(a) * 5.4, Math.sin(a) * 5.4, 1.35);
      ctx.fill();
    }
  } else if (visual === 'salvo') {
    for (let i = 0; i < 3; i += 1) {
      ctx.fillRect(-5 + i * 4.4, -3.2, 2.2, 6.4);
    }
  } else {
    ctx.beginPath();
    ctx.moveTo(0, -6.8);
    ctx.lineTo(3.2, -1.2);
    ctx.lineTo(1.3, -1.2);
    ctx.lineTo(1.3, 5.8);
    ctx.lineTo(-1.3, 5.8);
    ctx.lineTo(-1.3, -1.2);
    ctx.lineTo(-3.2, -1.2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 屏幕空间鼠标蓄力环：
 * - 深色机械底盘 + 12 齿棘轮刻度；
 * - 蓄力中：弹种色进度弧 + 中心弹种图标 + 预计弹丸数 + 黄铜蓄力弹库指示；
 * - 满蓄：金色双层脉冲 + 四角星芒；
 * - 冷却中：陶瓷灰恢复弧 + 指针 + 剩余秒数。
 */
export function paintChargeWheel(ctx: CanvasRenderingContext2D, options: ChargeWheelOptions): void {
  const profile = chargeArtProfile(options.visual);
  const radius = CHARGE_ART_MODEL.wheelRadius;
  const progress = clamp01(options.progress);
  const pulseSeed = options.visual === 'pellet' ? 0.4 : options.visual === 'salvo' ? 1.2 : 2.1;
  const pulse = chargeArtPulse(options.time, pulseSeed);

  ctx.save();
  ctx.translate(options.x, options.y);

  // 1) 深色金属底盘
  const backing = ctx.createRadialGradient(0, 0, 2, 0, 0, radius + 5);
  backing.addColorStop(0, 'rgba(8, 15, 28, 0.82)');
  backing.addColorStop(0.72, 'rgba(4, 9, 16, 0.74)');
  backing.addColorStop(1, 'rgba(4, 9, 16, 0.2)');
  ctx.fillStyle = backing;
  circlePath(ctx, 0, 0, radius + 5);
  ctx.fill();
  circlePath(ctx, 0, 0, radius + 5);
  ctx.strokeStyle = rgba(P.mechanicalLight, 0.55);
  ctx.lineWidth = 1;
  ctx.stroke();

  // 2) 12 齿棘轮刻度
  for (let i = 0; i < CHARGE_ART_MODEL.wheelTickCount; i += 1) {
    const a = -Math.PI / 2 + (i * TAU) / CHARGE_ART_MODEL.wheelTickCount;
    const major = i % 3 === 0;
    const r0 = radius + 1.5;
    const r1 = radius + (major ? 5.2 : 3.3);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = major ? rgba(P.brass, 0.72) : rgba(P.mechanicalLight, 0.55);
    ctx.lineWidth = major ? 1.5 : 0.9;
    ctx.stroke();
  }

  if (options.active) {
    // 3) 蓄力进度弧
    circlePath(ctx, 0, 0, radius);
    ctx.strokeStyle = rgba(options.accent, 0.16);
    ctx.lineWidth = 4;
    ctx.stroke();
    if (progress > 0.002) {
      ctx.save();
      ctx.shadowColor = rgba(options.accent, 0.75);
      ctx.shadowBlur = 7;
      ctx.beginPath();
      ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + TAU * progress);
      ctx.strokeStyle = options.ready ? P.gold : options.accent;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
      const head = -Math.PI / 2 + TAU * progress;
      ctx.fillStyle = rgba(P.hot, 0.9);
      circlePath(ctx, Math.cos(head) * radius, Math.sin(head) * radius, 2.1);
      ctx.fill();
    }

    // 4) 中心弹种图标 + 弹丸数
    paintChargeGlyph(ctx, options.visual, options.accent, progress);
    ctx.fillStyle = options.ready ? P.hot : rgba(P.ceramic, 0.9);
    ctx.font = 'bold 9px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(chargeArtShotsLabel(options.shots), 0, 8.5);

    // 5) 底缘蓄力弹库指示：容量小圆点，耗尽时变暗
    const pips = Math.max(1, Math.min(4, Math.round(options.ammoMax)));
    for (let i = 0; i < pips; i += 1) {
      const px = (i - (pips - 1) / 2) * 5.2;
      const filled = i < options.ammo;
      circlePath(ctx, px, radius * 0.62, 1.45);
      ctx.fillStyle = filled ? rgba(P.brass, 0.95) : rgba(P.mechanicalLight, 0.32);
      ctx.fill();
      ctx.strokeStyle = rgba(P.seam, 0.8);
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }

    // 6) 满蓄脉冲
    if (options.ready) {
      const ring = radius + 3.5 + pulse * 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, ring, 0, TAU);
      ctx.strokeStyle = rgba(P.gold, 0.3 + pulse * 0.4);
      ctx.lineWidth = 1.1 + pulse * 0.8;
      ctx.stroke();
      paintFourPointFlare(ctx, 0, 0, radius * (0.72 + pulse * 0.24), P.hot, 0.24 + pulse * 0.26);
    }
  } else {
    // 7) 共享冷却：陶瓷灰恢复弧 + 指针 + 剩余秒数
    const recovered = clamp01(options.cooldownProgress);
    circlePath(ctx, 0, 0, radius);
    ctx.strokeStyle = rgba(P.mechanicalLight, 0.3);
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + TAU * recovered);
    ctx.strokeStyle = rgba(P.ceramicShade, 0.72);
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 指针：棘轮角度随恢复进度转动
    const needle = chargeArtCooldownNeedle(recovered);
    ctx.save();
    ctx.rotate(needle);
    ctx.fillStyle = rgba(P.brass, 0.7);
    ctx.beginPath();
    ctx.moveTo(radius - 2, 0);
    ctx.lineTo(radius - 7, -2.1);
    ctx.lineTo(radius - 7, 2.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = rgba(P.ceramic, 0.88);
    ctx.font = 'bold 9px Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const remain = Math.max(0, options.cooldownRemain);
    ctx.fillText(remain >= 1 ? remain.toFixed(1) : remain.toFixed(2), 0, 1);
    ctx.fillStyle = rgba(P.mechanicalLight, 0.85);
    ctx.font = 'bold 6px Consolas, "Cascadia Code", monospace';
    ctx.fillText('CD', 0, 10.5);

    // 空弹库指示
    const pips = Math.max(1, Math.min(4, Math.round(options.ammoMax)));
    for (let i = 0; i < pips; i += 1) {
      const px = (i - (pips - 1) / 2) * 5.2;
      circlePath(ctx, px, radius * 0.62, 1.45);
      ctx.fillStyle = i < options.ammo ? rgba(P.brass, 0.95) : rgba(P.mechanicalLight, 0.28);
      ctx.fill();
    }
  }

  ctx.restore();
}