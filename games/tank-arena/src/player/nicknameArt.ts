/**
 * 玩家昵称铭牌美术（纯程序化 Canvas，零图片资源）
 *
 * 设计语言：沿用「精密沙盘」的深海军蓝底 + 工程网格 + 切角金属边框；
 * 我方青蓝、敌方玫红、中立琥珀。昵称被包装成一枚战术呼号牌：
 * - 切角外框 + 阵营色描边 + 内侧细线；
 * - 细网格、外缘斜纹、周期扫描光与呼吸式辉光；
 * - 左侧菱形阵营标记 + 粗体昵称 + 等宽字副读数。
 *
 * 本文件只负责色板 / 纯函数 / Canvas 绘制，不依赖 DOM 布局与随机源。
 */

export type NicknameArtSide = 'player' | 'enemy' | 'neutral';
export type NicknameArtAlign = 'left' | 'right';

export interface NicknameArtPalette {
  accent: string;
  accentSoft: string;
  accentDeep: string;
  light: string;
  glow: string;
  scan: string;
  frame: string;
  text: string;
  muted: string;
  plateTop: string;
  plateBottom: string;
}

export const NICKNAME_ART_PALETTE: Readonly<Record<NicknameArtSide, NicknameArtPalette>> = Object.freeze({
  player: Object.freeze({
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.58)',
    accentDeep: '#0c4a6e',
    light: '#bae6fd',
    glow: 'rgba(56, 189, 248, 0.62)',
    scan: 'rgba(56, 189, 248, 0.22)',
    frame: 'rgba(56, 189, 248, 0.72)',
    text: '#f0f9ff',
    muted: '#7dd3fc',
    plateTop: '#071827',
    plateBottom: '#050d18',
  }),
  enemy: Object.freeze({
    accent: '#fb7185',
    accentSoft: 'rgba(251, 113, 133, 0.58)',
    accentDeep: '#881337',
    light: '#fecdd3',
    glow: 'rgba(251, 113, 133, 0.62)',
    scan: 'rgba(251, 113, 133, 0.22)',
    frame: 'rgba(251, 113, 133, 0.72)',
    text: '#fff1f2',
    muted: '#fda4af',
    plateTop: '#1d0a11',
    plateBottom: '#0d0509',
  }),
  neutral: Object.freeze({
    accent: '#fbbf24',
    accentSoft: 'rgba(251, 191, 36, 0.58)',
    accentDeep: '#78350f',
    light: '#fde68a',
    glow: 'rgba(251, 191, 36, 0.52)',
    scan: 'rgba(251, 191, 36, 0.2)',
    frame: 'rgba(251, 191, 36, 0.66)',
    text: '#fffbeb',
    muted: '#fcd34d',
    plateTop: '#1a1206',
    plateBottom: '#0b0803',
  }),
});

export const NICKNAME_ART_MODEL = {
  /** 切角占铭牌高度的比例与上下限 */
  notchRatio: 0.28,
  notchMin: 3,
  notchMax: 10,
  /** 外缘阵营色竖条宽度（px） */
  accentWidth: 3,
  /** 背景工程网格间距（px） */
  gridStep: 16,
  /** 扫描光一个完整周期的秒数 */
  scanPeriod: 4.6,
  /** 扫描光带宽（px） */
  scanWidth: 52,
  /** 标签 / 昵称 / 副读数的字号相对铭牌高度 */
  labelHeightRatio: 0.46,
  metaHeightRatio: 0.28,
  tagHeightRatio: 0.22,
  /** 保存闪光持续时间（秒） */
  flashLife: 0.75,
} as const;

export function clampNicknameArt(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

/** 扫描光相位：0 → 1 循环，seed 用于不同铭牌错开扫描节奏 */
export function nicknameScanPhase(time: number, seed = 0): number {
  const period = Math.max(0.1, NICKNAME_ART_MODEL.scanPeriod);
  const raw = (Number.isFinite(time) ? time : 0) / period + seed * 0.137;
  const phase = raw % 1;
  return phase < 0 ? phase + 1 : phase;
}

/** 呼吸辉光强度：0.55–1，seed 让双方铭牌不完全同步 */
export function nicknameGlow(time: number, seed = 0): number {
  const t = Number.isFinite(time) ? time : 0;
  return 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.8 + seed * 1.37));
}

/** 把画布文字按像素宽度截断为「…」结尾的短文本 */
export function fitNicknameArtText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 1) {
    chars.pop();
    const candidate = `${chars.join('')}…`;
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  return '…';
}

export interface NicknamePlateOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  nickname: string;
  side?: NicknameArtSide;
  align?: NicknameArtAlign;
  time?: number;
  seed?: number;
  /** 铭牌上沿的小标签（预览 / 大厅使用；HUD 可省略） */
  tag?: string;
  /** 右侧（左对齐）/ 左侧（右对齐）的等宽副读数，如 3000/3000 */
  meta?: string;
  compact?: boolean;
  /** 0–1 保存闪白 / 受击闪光 */
  flash?: number;
  alpha?: number;
}

function tracePlatePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  notch: number,
  align: NicknameArtAlign,
): void {
  ctx.beginPath();
  if (align === 'left') {
    ctx.moveTo(x + notch, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h - notch);
    ctx.lineTo(x + w - notch, y + h);
    ctx.lineTo(x, y + h);
    ctx.lineTo(x, y + notch);
  } else {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w - notch, y);
    ctx.lineTo(x + w, y + notch);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x + notch, y + h);
    ctx.lineTo(x, y + h - notch);
  }
  ctx.closePath();
}

function paintDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  fill: string,
  stroke: string,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - radius);
  ctx.lineTo(cx + radius, cy);
  ctx.lineTo(cx, cy + radius);
  ctx.lineTo(cx - radius, cy);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/**
 * 绘制一枚昵称铭牌。
 * x/y 为左上角；align='left' 时菱形与昵称靠左、副读数靠右，'right' 镜像。
 */
export function paintNicknamePlate(ctx: CanvasRenderingContext2D, options: NicknamePlateOptions): void {
  const w = Math.max(56, options.width);
  const h = Math.max(18, options.height);
  const x = options.x;
  const y = options.y;
  const side = options.side ?? 'player';
  const palette = NICKNAME_ART_PALETTE[side];
  const align = options.align ?? 'left';
  const time = options.time ?? 0;
  const seed = options.seed ?? 0;
  const glow = nicknameGlow(time, seed);
  const flash = clampNicknameArt(options.flash ?? 0);
  const alpha = clampNicknameArt(options.alpha ?? 1);
  const notch = clampNicknameArt(
    h * NICKNAME_ART_MODEL.notchRatio,
    NICKNAME_ART_MODEL.notchMin,
    NICKNAME_ART_MODEL.notchMax,
  );
  const nickname = String(options.nickname || '').trim() || '未命名';
  const tag = options.tag?.trim() ?? '';
  const meta = options.meta?.trim() ?? '';
  const showTag = tag.length > 0 && h >= 38;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 底色 + 阵营色外发光
  ctx.save();
  ctx.shadowColor = palette.glow;
  ctx.shadowBlur = 10 + 9 * glow;
  tracePlatePath(ctx, x, y, w, h, notch, align);
  const plateFill = ctx.createLinearGradient(0, y, 0, y + h);
  plateFill.addColorStop(0, palette.plateTop);
  plateFill.addColorStop(1, palette.plateBottom);
  ctx.fillStyle = plateFill;
  ctx.fill();
  ctx.restore();

  // 外框 + 内侧细线
  tracePlatePath(ctx, x, y, w, h, notch, align);
  ctx.strokeStyle = palette.frame;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  ctx.globalAlpha = alpha * 0.55;
  tracePlatePath(ctx, x + 2, y + 2, w - 4, h - 4, Math.max(1, notch - 1), align);
  ctx.strokeStyle = palette.accentSoft;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // 裁剪进铭牌内部：工程网格 / 斜纹 / 扫描光 / 闪白
  ctx.save();
  tracePlatePath(ctx, x, y, w, h, notch, align);
  ctx.clip();

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
  ctx.lineWidth = 1;
  for (let gx = x + NICKNAME_ART_MODEL.gridStep; gx < x + w; gx += NICKNAME_ART_MODEL.gridStep) {
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(gx, y + h);
    ctx.stroke();
  }
  for (let gy = y + NICKNAME_ART_MODEL.gridStep; gy < y + h; gy += NICKNAME_ART_MODEL.gridStep) {
    ctx.beginPath();
    ctx.moveTo(x, gy);
    ctx.lineTo(x + w, gy);
    ctx.stroke();
  }

  ctx.save();
  const edgeX = align === 'left' ? x : x + w - 12;
  ctx.beginPath();
  ctx.rect(edgeX, y, 12, h);
  ctx.clip();
  ctx.globalAlpha = alpha * 0.18;
  ctx.strokeStyle = palette.accent;
  ctx.lineWidth = 1;
  for (let offset = -h; offset < 12 + h; offset += 6) {
    ctx.beginPath();
    ctx.moveTo(edgeX + offset, y);
    ctx.lineTo(edgeX + offset + h, y + h);
    ctx.stroke();
  }
  ctx.restore();

  const scanPhase = nicknameScanPhase(time, seed);
  const scanX = x - NICKNAME_ART_MODEL.scanWidth + (w + NICKNAME_ART_MODEL.scanWidth * 2) * scanPhase;
  const scanGradient = ctx.createLinearGradient(
    scanX - NICKNAME_ART_MODEL.scanWidth / 2,
    0,
    scanX + NICKNAME_ART_MODEL.scanWidth / 2,
    0,
  );
  scanGradient.addColorStop(0, 'rgba(255, 255, 255, 0)');
  scanGradient.addColorStop(0.5, palette.scan);
  scanGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = scanGradient;
  ctx.fillRect(scanX - NICKNAME_ART_MODEL.scanWidth / 2, y, NICKNAME_ART_MODEL.scanWidth, h);

  if (flash > 0) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(flash * 0.32).toFixed(3)})`;
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();

  // 外缘阵营色竖条 + 端部铆钉
  const accentH = Math.max(8, h - 6);
  const accentX = align === 'left' ? x + 1 : x + w - NICKNAME_ART_MODEL.accentWidth - 1;
  const accentFill = ctx.createLinearGradient(0, y + 3, 0, y + 3 + accentH);
  accentFill.addColorStop(0, palette.light);
  accentFill.addColorStop(1, palette.accentDeep);
  ctx.fillStyle = accentFill;
  ctx.fillRect(accentX, y + 3, NICKNAME_ART_MODEL.accentWidth, accentH);

  const isCompact = options.compact === true;
  const padding = isCompact ? Math.max(5, Math.min(9, h * 0.32)) : Math.max(7, Math.min(14, h * 0.34));
  const iconRadius = Math.max(2.4, Math.min(5, h * 0.13));
  const iconX = align === 'left' ? x + padding + iconRadius : x + w - padding - iconRadius;
  const iconY = h >= 38 ? y + h * 0.55 : y + h / 2;
  const labelFont = Math.round(
    clampNicknameArt(h * (isCompact ? 0.5 : NICKNAME_ART_MODEL.labelHeightRatio), 10, 30),
  );
  const metaFont = Math.round(clampNicknameArt(h * NICKNAME_ART_MODEL.metaHeightRatio, 7, 13));
  const tagFont = Math.round(clampNicknameArt(h * NICKNAME_ART_MODEL.tagHeightRatio, 6, 11));
  const textStart = align === 'left' ? iconX + iconRadius + 6 : iconX - iconRadius - 6;

  ctx.font = `${metaFont}px "Cascadia Code", Consolas, monospace`;
  const metaWidth = meta ? ctx.measureText(meta).width : 0;
  ctx.font = `700 ${labelFont}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  const maxLabelWidth = Math.max(
    24,
    w - padding * 2 - (iconRadius * 2 + 6) - metaWidth - (meta ? 10 : 0),
  );
  const fittedName = fitNicknameArtText(ctx, nickname, maxLabelWidth);
  const labelY = showTag ? y + h * 0.59 : y + h / 2;

  if (showTag) {
    ctx.font = `${tagFont}px "Cascadia Code", Consolas, monospace`;
    ctx.textAlign = align === 'left' ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.muted;
    ctx.fillText(tag, textStart, y + h * 0.26);
  }

  ctx.save();
  ctx.shadowColor = palette.glow;
  ctx.shadowBlur = 6 + 5 * glow;
  ctx.font = `700 ${labelFont}px "Segoe UI", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = align === 'left' ? 'left' : 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.text;
  ctx.fillText(fittedName, textStart, labelY);
  ctx.restore();

  if (meta) {
    ctx.font = `${metaFont}px "Cascadia Code", Consolas, monospace`;
    ctx.textAlign = align === 'left' ? 'right' : 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.muted;
    ctx.fillText(meta, align === 'left' ? x + w - padding : x + padding, showTag ? y + h * 0.77 : y + h / 2);
  }

  paintDiamond(ctx, iconX, iconY, iconRadius, palette.accentDeep, palette.light);
  ctx.restore();
}