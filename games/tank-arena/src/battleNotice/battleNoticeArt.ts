/**
 * 战斗内「复活提醒」美术（屏幕空间 Canvas，不含外部资源）
 *
 * 用于联机 / 人机中非本人复活的轻量通知卡：
 * - 敌方复活：琥珀色战术告警，雷达截获风格；
 * - 队友复活：青绿色友方信号，补给 / 归队风格；
 * - 车库补车时显示「对手车库补车 2/6」与坦克名。
 *
 * 卡片从屏幕右上角滑入，短暂停留后淡出；不使用全屏遮罩，不干扰战斗视野。
 */

export type BattleNoticeKind = 'enemy' | 'ally';

export interface BattleNoticeFx {
  kind: BattleNoticeKind;
  title: string;
  detail: string;
  age: number;
  life: number;
  seed: number;
}

export const BATTLE_NOTICE_ART = {
  /** 卡片设计宽度（窄屏自动收缩） */
  width: 348,
  minWidth: 250,
  /** 首张卡片距屏幕顶部距离 */
  top: 74,
  gap: 8,
  enterTime: 0.26,
  exitTime: 0.34,
  life: 2.6,
  panelDeep: '#050B15',
  panelHi: '#0B192A',
  steel: '#94A3B8',
  white: '#F1F8FF',
  enemy: '#FBBF24',
  ally: '#5EF1C0',
} as const;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function smooth01(value: number): number {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
}

/** 通知卡透明度：入场淡入 / 离场淡出，供渲染与测试共用 */
export function battleNoticeAlpha(age: number, life: number): number {
  const safeLife = Math.max(0.001, life);
  const tIn = clamp01(age / BATTLE_NOTICE_ART.enterTime);
  const tOut = clamp01((safeLife - age) / BATTLE_NOTICE_ART.exitTime);
  return Math.min(smooth01(tIn), smooth01(tOut));
}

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

function paintRespawnIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  kind: BattleNoticeKind,
  accent: string,
  age: number,
  seed: number,
): void {
  const spin = age * (kind === 'enemy' ? 0.9 : -0.7) + seed * 0.001;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(spin);
  ctx.strokeStyle = accent;
  ctx.fillStyle = accent;
  ctx.lineWidth = 1.2;
  // 外圈：断续刻度环
  for (let i = 0; i < 4; i += 1) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, i * (Math.PI / 2) + 0.12, i * (Math.PI / 2) + 0.72);
    ctx.stroke();
  }
  // 中心：敌方用三角截获符号，友方用菱形归队符号
  ctx.beginPath();
  if (kind === 'enemy') {
    ctx.moveTo(0, -radius * 0.46);
    ctx.lineTo(radius * 0.42, radius * 0.32);
    ctx.lineTo(-radius * 0.42, radius * 0.32);
  } else {
    ctx.moveTo(0, -radius * 0.52);
    ctx.lineTo(radius * 0.48, 0);
    ctx.lineTo(0, radius * 0.52);
    ctx.lineTo(-radius * 0.48, 0);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 绘制屏幕右上角的复活提醒卡。
 * - index 用于竖向堆叠；
 * - detail 为空时自动收缩为单行标题卡。
 */
export function paintBattleNotice(
  ctx: CanvasRenderingContext2D,
  notice: BattleNoticeFx,
  viewWidth: number,
  index = 0,
): void {
  const alpha = battleNoticeAlpha(notice.age, notice.life);
  if (alpha <= 0.004) return;

  const accent = notice.kind === 'enemy' ? BATTLE_NOTICE_ART.enemy : BATTLE_NOTICE_ART.ally;
  const panelWidth = Math.max(
    BATTLE_NOTICE_ART.minWidth,
    Math.min(BATTLE_NOTICE_ART.width, viewWidth - 32),
  );
  const panelHeight = notice.detail ? 68 : 54;
  const tIn = clamp01(notice.age / BATTLE_NOTICE_ART.enterTime);
  const slide = (1 - smooth01(tIn)) * 28;
  const x = viewWidth - panelWidth - 16 + slide;
  const y = BATTLE_NOTICE_ART.top + index * (panelHeight + BATTLE_NOTICE_ART.gap);

  ctx.save();
  ctx.globalAlpha = alpha;

  // 卡片底：深色半透明终端面板 + 右侧类别色微光
  const panel = ctx.createLinearGradient(x, y, x + panelWidth, y + panelHeight);
  panel.addColorStop(0, 'rgba(7, 16, 28, 0.9)');
  panel.addColorStop(0.68, 'rgba(7, 16, 28, 0.78)');
  panel.addColorStop(1, notice.kind === 'enemy' ? 'rgba(43, 28, 8, 0.66)' : 'rgba(8, 38, 31, 0.62)');
  roundRectPath(ctx, x, y, panelWidth, panelHeight, 9);
  ctx.fillStyle = panel;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = alpha * 0.62;
  ctx.lineWidth = 1;
  ctx.stroke();

  // 左侧类别色竖条 + 四角括号
  ctx.globalAlpha = alpha;
  ctx.fillStyle = accent;
  ctx.fillRect(x, y + 8, 3, panelHeight - 16);
  ctx.strokeStyle = accent;
  ctx.globalAlpha = alpha * 0.5;
  ctx.beginPath();
  ctx.moveTo(x + 8, y + 5);
  ctx.lineTo(x + 8, y + 1);
  ctx.lineTo(x + 18, y + 1);
  ctx.stroke();

  // 扫过卡片内部的极细扫描线
  const scanY = y + 8 + (((notice.age * 54 + notice.seed * 0.13) % Math.max(1, panelHeight - 16)) | 0);
  ctx.globalAlpha = alpha * 0.16;
  ctx.strokeStyle = accent;
  ctx.beginPath();
  ctx.moveTo(x + 12, scanY);
  ctx.lineTo(x + panelWidth - 10, scanY);
  ctx.stroke();
  ctx.globalAlpha = alpha;

  // 左侧雷达 / 归队图标
  paintRespawnIcon(ctx, x + 26, y + panelHeight / 2, 9, notice.kind, accent, notice.age, notice.seed);

  // 标题与副标题
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = BATTLE_NOTICE_ART.white;
  ctx.font = '700 13.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  ctx.fillText(notice.title, x + 44, y + (notice.detail ? 23 : panelHeight / 2));
  if (notice.detail) {
    ctx.fillStyle = BATTLE_NOTICE_ART.steel;
    ctx.font = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillText(notice.detail, x + 44, y + 44);
  }

  // 右上角类别标识
  ctx.textAlign = 'right';
  ctx.fillStyle = accent;
  ctx.globalAlpha = alpha * 0.7;
  ctx.font = '8px Consolas, monospace';
  ctx.fillText(notice.kind === 'enemy' ? 'SIGNAL · ENEMY' : 'SIGNAL · ALLY', x + panelWidth - 10, y + 13);
  ctx.globalAlpha = alpha;

  // 底部寿命进度条
  const remain = clamp01(1 - notice.age / Math.max(0.001, notice.life));
  ctx.fillStyle = accent;
  ctx.globalAlpha = alpha * 0.38;
  ctx.fillRect(x + 44, y + panelHeight - 7, Math.max(0, panelWidth - 56) * remain, 1);
  ctx.restore();
}