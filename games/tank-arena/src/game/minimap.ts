/**
 * 战术小地图（左上角雷达，仅显示玩家当前视野范围）
 *
 * 纯逻辑与 Canvas 绘制分离：
 * - 视野布局 / 网格步长 / 雷达扫描模型（RadarModel）不依赖 DOM，可在 Node 中直接测试；
 * - 美术贴图来自 src/minimapArt（车体 / 基地 / 回波环 / 准星 / 扫描扇面 / 网格块 / 边框角标），
 *   运行时以程序化贴图集直接 drawImage 复用；
 * - MinimapRadar 每帧按当前镜头视野裁剪绘制地形 / 墙体 / 世界对齐网格，
 *   再叠加雷达扫描扇面、回波目标、基地与玩家 / 敌方标记（不绘制炮弹轨迹）。
 */

import type { MapState, MapWall, Point, TerrainShape } from '../mapModel';
import {
  MINIMAP_ART_GEOMETRY,
  MINIMAP_ART_MASTER,
  MINIMAP_ART_PALETTE,
  MINIMAP_RUNTIME_ICON_SIZES,
  MINIMAP_SWEEP_ART,
  createMinimapArtTextures,
  paintMinimapBaseHealthBar,
  paintMinimapFrame,
  paintMinimapTerrain,
  paintMinimapWall,
  rgbaColor,
  type MinimapArtTextures,
} from '../minimapArt';

/* ───────────────────────── 常量 ───────────────────────── */

/** 小地图显示上限（CSS px）：按当前视野宽高比等比缩放 */
export const MINIMAP_MAX_WIDTH = 200;
export const MINIMAP_MAX_HEIGHT = 136;
/** 网格最小像素间距（CSS px）：低于该间距自动放大网格步长 */
export const MINIMAP_MIN_GRID_PX = 12;
/** 网格步长候选（世界格） */
export const MINIMAP_GRID_STEPS: readonly number[] = [2, 4, 5, 8, 10, 16, 20, 25, 32, 40, 50, 64, 80, 100];
/** 雷达扫描角速度（rad/s，屏幕顺时针方向） */
export const RADAR_SWEEP_SPEED = 2.2;
/** 扫描线扫过目标后回波保持时间（秒） */
export const RADAR_PING_HOLD = 1.8;
/** 回波扩散圈动画时长（秒） */
export const RADAR_PING_RING_LIFE = 0.8;
/** 雷达初始扫描角（rad，指向正上方） */
export const RADAR_INITIAL_ANGLE = -Math.PI / 2;
/** 距离环半径（世界格） */
const RADAR_RANGE_RINGS: readonly number[] = [5, 10, 15, 20, 30, 40];

/** 雷达回波目标 id */
export const CONTACT_ENEMY = 'enemy-tank';
export const CONTACT_PLAYER_BASE = 'player-base';
export const CONTACT_ENEMY_BASE = 'enemy-base';

const TAU = Math.PI * 2;

/* ───────────────────────── 视野布局与网格 ───────────────────────── */

export interface MinimapLayout {
  /** 小地图显示宽度（CSS px） */
  width: number;
  /** 小地图显示高度（CSS px） */
  height: number;
  /** 世界格 → 小地图像素的比例（px / cell） */
  scale: number;
  /** 视野宽（世界格） */
  viewWidth: number;
  /** 视野高（世界格） */
  viewHeight: number;
  /** 网格间距（世界格） */
  gridStep: number;
}

/** 按视野宽高比等比缩放，选出不小于 minPx 的最小网格步长 */
export function chooseGridStep(scale: number, minPx = MINIMAP_MIN_GRID_PX): number {
  for (const step of MINIMAP_GRID_STEPS) {
    if (step * scale >= minPx) return step;
  }
  return MINIMAP_GRID_STEPS[MINIMAP_GRID_STEPS.length - 1]!;
}

/**
 * 小地图只覆盖当前镜头视野：输入视野宽高（世界格），输出与视野同宽高比的显示尺寸。
 * 宽高保持浮点值，避免取整导致视野边缘与画布边缘错位。
 */
export function computeMinimapLayout(
  viewWidthCells: number,
  viewHeightCells: number,
  maxWidth = MINIMAP_MAX_WIDTH,
  maxHeight = MINIMAP_MAX_HEIGHT,
): MinimapLayout {
  const viewWidth = Math.max(1e-3, viewWidthCells);
  const viewHeight = Math.max(1e-3, viewHeightCells);
  const scale = Math.min(maxWidth / viewWidth, maxHeight / viewHeight);
  return {
    width: viewWidth * scale,
    height: viewHeight * scale,
    scale,
    viewWidth,
    viewHeight,
    gridStep: chooseGridStep(scale),
  };
}

/** 世界格坐标 → 小地图像素坐标（viewX / viewY 为当前镜头视野左上角，世界格） */
export function worldToMinimap(
  x: number,
  y: number,
  layout: MinimapLayout,
  viewX: number,
  viewY: number,
): Point {
  return { x: (x - viewX) * layout.scale, y: (y - viewY) * layout.scale };
}

/** 角度归一化到 [0, 2π) */
export function normalizeAngle(rad: number): number {
  const v = rad % TAU;
  return v < 0 ? v + TAU : v;
}

function clampRange(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/* ───────────────────────── 雷达扫描模型（纯逻辑） ───────────────────────── */

export interface RadarContactInput {
  id: string;
  x: number;
  y: number;
}

export interface RadarContactState {
  /** 回波亮度 0–1：被扫描线扫中瞬间置 1，随后随时间线性衰减 */
  glow: number;
  /** 距最近一次被扫中的时间（秒）；从未被扫中为 Infinity */
  pingAge: number;
}

export interface RadarModelOptions {
  initialAngle?: number;
  sweepSpeed?: number;
  pingHold?: number;
  ringLife?: number;
}

/**
 * 雷达扫描模型：扫描线按固定角速度顺时针旋转；
 * 当本帧扫过的角度区间覆盖某个目标相对雷达原点（玩家）的方位角时，触发一次回波。
 */
export class RadarModel {
  private readonly initialAngle: number;
  private readonly sweepSpeed: number;
  private readonly pingHold: number;
  private readonly ringLife: number;
  private angle: number;
  private readonly states = new Map<string, RadarContactState>();

  constructor(options: RadarModelOptions = {}) {
    this.initialAngle = normalizeAngle(options.initialAngle ?? RADAR_INITIAL_ANGLE);
    this.sweepSpeed = Math.max(0, options.sweepSpeed ?? RADAR_SWEEP_SPEED);
    this.pingHold = Math.max(1e-3, options.pingHold ?? RADAR_PING_HOLD);
    this.ringLife = Math.max(1e-3, options.ringLife ?? RADAR_PING_RING_LIFE);
    this.angle = this.initialAngle;
  }

  /** 当前扫描角（归一化到 [0, 2π)） */
  get sweepAngle(): number {
    return this.angle;
  }

  get pingRingLife(): number {
    return this.ringLife;
  }

  reset(): void {
    this.angle = this.initialAngle;
    this.states.clear();
  }

  contact(id: string): RadarContactState | undefined {
    return this.states.get(id);
  }

  /**
   * 推进扫描 dt 秒：
   * - 所有已有目标回波衰减、pingAge 递增；
   * - 扫描线推进，本帧扫过区间内的目标触发回波（glow=1、pingAge=0）；
   * 返回本帧新触发回波的目标 id 列表（按传入顺序）。
   */
  update(dt: number, origin: Point, contacts: readonly RadarContactInput[]): string[] {
    const step = Math.max(0, dt);
    for (const st of this.states.values()) {
      st.glow = Math.max(0, st.glow - step / this.pingHold);
      st.pingAge += step;
    }
    if (step <= 0) return [];

    const prevBearing = this.angle;
    const swept = this.sweepSpeed * step;
    this.angle = normalizeAngle(prevBearing + swept);
    const covered = Math.min(swept, TAU);
    const pinged: string[] = [];
    for (const c of contacts) {
      let st = this.states.get(c.id);
      if (!st) {
        st = { glow: 0, pingAge: Number.POSITIVE_INFINITY };
        this.states.set(c.id, st);
      }
      const bearing = normalizeAngle(Math.atan2(c.y - origin.y, c.x - origin.x));
      const delta = normalizeAngle(bearing - prevBearing);
      // 扫描区间按半开区间 (prev, prev+swept] 判定：目标恰好压在上一帧扫描线上时
      // 上一帧已触发过回波（pingAge == 本帧步长），本帧不重复触发
      const onPreviousLine = delta <= 1e-9 && st.pingAge <= step + 1e-9;
      if (delta <= covered && !onPreviousLine) {
        st.glow = 1;
        st.pingAge = 0;
        pinged.push(c.id);
      }
    }
    return pinged;
  }
}

/* ───────────────────────── 每帧绘制数据 ───────────────────────── */

export interface MinimapTankMarker {
  x: number;
  y: number;
  hullAngle: number;
  alive: boolean;
}

export interface MinimapPlayerMarker extends MinimapTankMarker {
  turretAngle: number;
}

export interface MinimapBaseMarker {
  x: number;
  y: number;
  /** 基地耐久比例 0–1 */
  hpRatio: number;
  alive: boolean;
}

/** 当前镜头视野矩形（世界格）：小地图显示范围与雷达回波判定范围 */
export interface MinimapCameraRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MinimapFrame {
  player: MinimapPlayerMarker;
  enemy: MinimapTankMarker;
  /** 团队模式：其他友军（不含玩家本人） */
  allies?: MinimapTankMarker[];
  /** 团队模式：全部敌军（含 enemy；缺省仅绘制 enemy） */
  enemies?: MinimapTankMarker[];
  playerBase: MinimapBaseMarker | null;
  enemyBase: MinimapBaseMarker | null;
  camera: MinimapCameraRect;
  /** 世界层旋转角（rad，可选）：使玩家车头固定指向小地图上方 */
  rotation?: number;
}

/* ───────────────────────── 视野裁剪辅助 ───────────────────────── */

function terrainIntersectsRect(shape: TerrainShape, x0: number, y0: number, x1: number, y1: number): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  switch (shape.kind) {
    case 'ellipse': {
      const r = Math.max(shape.rx, shape.ry);
      add(shape.cx - r, shape.cy - r);
      add(shape.cx + r, shape.cy + r);
      break;
    }
    case 'rect': {
      const r = Math.hypot(shape.w, shape.h) / 2;
      const cx = shape.x + shape.w / 2;
      const cy = shape.y + shape.h / 2;
      add(cx - r, cy - r);
      add(cx + r, cy + r);
      break;
    }
    case 'ring': {
      const r = Math.max(shape.rxOuter, shape.ryOuter);
      add(shape.cx - r, shape.cy - r);
      add(shape.cx + r, shape.cy + r);
      break;
    }
    case 'blob':
      for (const p of shape.points) add(p.x, p.y);
      break;
    case 'path': {
      const pad = shape.width / 2;
      for (const p of shape.points) add(p.x, p.y);
      if (Number.isFinite(minX)) {
        minX -= pad;
        maxX += pad;
        minY -= pad;
        maxY += pad;
      }
      break;
    }
  }
  if (!Number.isFinite(minX)) return false;
  return maxX >= x0 && minX <= x1 && maxY >= y0 && minY <= y1;
}

function wallIntersectsRect(wall: MapWall, x0: number, y0: number, x1: number, y1: number): boolean {
  switch (wall.shape) {
    case 'capsule': {
      const pad = wall.thickness / 2;
      return (
        Math.max(wall.x1, wall.x2) + pad >= x0 &&
        Math.min(wall.x1, wall.x2) - pad <= x1 &&
        Math.max(wall.y1, wall.y2) + pad >= y0 &&
        Math.min(wall.y1, wall.y2) - pad <= y1
      );
    }
    case 'circle':
      return (
        wall.x + wall.radius >= x0 &&
        wall.x - wall.radius <= x1 &&
        wall.y + wall.radius >= y0 &&
        wall.y - wall.radius <= y1
      );
    case 'rect': {
      // 旋转矩形用外接圆半径做保守剔除
      const r = Math.hypot(wall.w, wall.h) / 2;
      const cx = wall.x + wall.w / 2;
      const cy = wall.y + wall.h / 2;
      return cx + r >= x0 && cx - r <= x1 && cy + r >= y0 && cy - r <= y1;
    }
  }
}

/* ───────────────────────── Canvas 渲染器 ───────────────────────── */

export interface MinimapRadarOptions {
  /** 显示尺寸上限（CSS px），缺省为整合版左上角尺寸 200 × 136；预览页可放大展示 */
  maxWidth?: number;
  maxHeight?: number;
  /** 标记 / 回波环 / 边框角标的显示倍率，缺省 1；预览页放大展示时可同步放大 */
  iconScale?: number;
}

export class MinimapRadar {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly radar = new RadarModel();
  /** 小地图美术贴图集（车体 / 基地 / 回波环 / 准星 / 扫描扇面 / 网格块 / 边框角标） */
  private readonly art: MinimapArtTextures;
  private readonly gridPattern: CanvasPattern | null;
  private readonly maxWidth: number;
  private readonly maxHeight: number;
  private readonly iconScale: number;
  private layout: MinimapLayout;
  private map: MapState | null = null;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, options: MinimapRadarOptions = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建小地图 2D Canvas 上下文');
    this.ctx = ctx;
    this.maxWidth = options.maxWidth ?? MINIMAP_MAX_WIDTH;
    this.maxHeight = options.maxHeight ?? MINIMAP_MAX_HEIGHT;
    this.iconScale = Math.max(0.5, options.iconScale ?? 1);
    this.layout = computeMinimapLayout(1, 1, this.maxWidth, this.maxHeight);
    this.art = createMinimapArtTextures();
    this.gridPattern = ctx.createPattern(this.art.grid, 'repeat');
  }

  /** 切换地图：记录新地图并重置雷达扫描（小地图只显示视野，无需预烘焙整图） */
  setMap(map: MapState): void {
    this.map = map;
    this.radar.reset();
  }

  /** 视野尺寸变化（窗口缩放 / 布局变化）：按视野宽高比重算画布尺寸与缩放比例 */
  setViewport(viewWidthCells: number, viewHeightCells: number): void {
    if (!(viewWidthCells > 0) || !(viewHeightCells > 0)) return;
    const dpr = Math.min(2, Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));
    const layout = computeMinimapLayout(viewWidthCells, viewHeightCells, this.maxWidth, this.maxHeight);
    const same =
      dpr === this.dpr &&
      Math.abs(layout.width - this.layout.width) < 0.01 &&
      Math.abs(layout.height - this.layout.height) < 0.01 &&
      Math.abs(layout.scale - this.layout.scale) < 1e-6 &&
      layout.gridStep === this.layout.gridStep;
    if (same) return;
    this.dpr = dpr;
    this.layout = layout;
    this.canvas.width = Math.max(1, Math.round(layout.width * dpr));
    this.canvas.height = Math.max(1, Math.round(layout.height * dpr));
    this.canvas.style.width = `${layout.width}px`;
    this.canvas.style.height = `${layout.height}px`;
  }

  /** 重置战场时复位扫描角与回波 */
  resetSweep(): void {
    this.radar.reset();
  }

  getLayout(): MinimapLayout {
    return this.layout;
  }

  get sweepAngle(): number {
    return this.radar.sweepAngle;
  }

  /** 每帧：推进雷达扫描并绘制当前视野内的小地图（dt 为秒） */
  update(dt: number, frame: MinimapFrame): void {
    const layout = this.layout;
    const view = frame.camera;
    const rotation = frame.rotation ?? 0;
    const origin: Point = { x: frame.player.x, y: frame.player.y };
    const inView = (x: number, y: number): boolean =>
      x >= view.x && x <= view.x + view.width && y >= view.y && y <= view.y + view.height;

    // 只有进入当前视野的目标才参与雷达回波
    const contacts: RadarContactInput[] = [];
    const enemies = frame.enemies ?? [frame.enemy];
    enemies.forEach((enemy, index) => {
      if (!enemy.alive || !inView(enemy.x, enemy.y)) return;
      contacts.push({ id: index === 0 ? CONTACT_ENEMY : `enemy-${index}`, x: enemy.x, y: enemy.y });
    });
    if (frame.playerBase?.alive && inView(frame.playerBase.x, frame.playerBase.y)) {
      contacts.push({ id: CONTACT_PLAYER_BASE, x: frame.playerBase.x, y: frame.playerBase.y });
    }
    if (frame.enemyBase?.alive && inView(frame.enemyBase.x, frame.enemyBase.y)) {
      contacts.push({ id: CONTACT_ENEMY_BASE, x: frame.enemyBase.x, y: frame.enemyBase.y });
    }
    this.radar.update(dt, origin, contacts);

    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, layout.width, layout.height);
    if (!this.map) return;
    const originPx = worldToMinimap(origin.x, origin.y, layout, view.x, view.y);
    this.drawMap(ctx, this.map, layout, view, originPx, rotation);

    // 世界覆盖层随大地图一起旋转：雷达环 / 扫描扇面 / 准星 / 基地 / 敌我坦克
    ctx.save();
    this.applyRotation(ctx, originPx, rotation);
    this.drawRangeRings(ctx, originPx, layout);
    this.drawSweep(ctx, originPx, this.radar.sweepAngle, layout);
    this.drawReticle(ctx, originPx);
    if (frame.playerBase) this.drawBaseMarker(ctx, frame.playerBase, 'player', layout, view);
    if (frame.enemyBase) this.drawBaseMarker(ctx, frame.enemyBase, 'enemy', layout, view);
    (frame.allies ?? []).forEach((ally) => this.drawAlly(ctx, ally, layout, view));
    enemies.forEach((enemy, index) =>
      this.drawEnemy(ctx, enemy, layout, view, index === 0 ? CONTACT_ENEMY : `enemy-${index}`),
    );
    this.drawPlayer(ctx, frame.player, layout, view);
    ctx.restore();

    // 美术边框：四角角标 + 顶 / 左边刻度 + 内边框（始终水平，不参与世界旋转）
    paintMinimapFrame(
      ctx,
      layout.width,
      layout.height,
      this.art.frameCorner,
      MINIMAP_RUNTIME_ICON_SIZES.frameCorner * this.iconScale,
    );
  }

  /** 以玩家在小地图上的位置为圆心应用世界旋转 */
  private applyRotation(ctx: CanvasRenderingContext2D, originPx: Point, rotation: number): void {
    if (Math.abs(rotation) < 1e-6) return;
    ctx.translate(originPx.x, originPx.y);
    ctx.rotate(rotation);
    ctx.translate(-originPx.x, -originPx.y);
  }

  /** 按当前视野裁剪绘制地形与墙体（世界坐标变换，只画视野内的几何） */
  private drawMap(
    ctx: CanvasRenderingContext2D,
    map: MapState,
    layout: MinimapLayout,
    view: MinimapCameraRect,
    originPx: Point,
    rotation: number,
  ): void {
    const { scale } = layout;
    const dpr = this.dpr;
    const x0 = view.x - 2;
    const y0 = view.y - 2;
    const x1 = view.x + layout.viewWidth + 2;
    const y1 = view.y + layout.viewHeight + 2;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.applyRotation(ctx, originPx, rotation);
    ctx.scale(scale, scale);
    ctx.translate(-view.x, -view.y);
    ctx.fillStyle = MINIMAP_ART_PALETTE.void;
    ctx.fillRect(view.x, view.y, layout.viewWidth, layout.viewHeight);

    // 雷达风格地形：致命地形斜纹警示，普通地形低对比底纹
    for (const shape of map.terrains) {
      if (!terrainIntersectsRect(shape, x0, y0, x1, y1)) continue;
      if (shape.kind === 'path' && shape.points.length < 2) continue;
      paintMinimapTerrain(ctx, shape);
    }

    // 雷达风格墙体：深缝包边 + 阵营 / 中性主色 + 亮芯高光
    for (const wall of map.walls) {
      if (!wallIntersectsRect(wall, x0, y0, x1, y1)) continue;
      paintMinimapWall(ctx, wall);
    }
    ctx.restore();

    // 像素空间：与世界格对齐的网格
    this.drawGrid(ctx, layout, view, originPx, rotation);
  }

  /** 网格：用美术网格贴图平铺（随镜头移动但与世界格对齐），每 5 格再叠一条主网格线 */
  private drawGrid(
    ctx: CanvasRenderingContext2D,
    layout: MinimapLayout,
    view: MinimapCameraRect,
    originPx: Point,
    rotation: number,
  ): void {
    const { gridStep, scale, width, height } = layout;
    const stepPx = gridStep * scale;
    const firstX = Math.ceil((view.x - 1e-9) / gridStep) * gridStep;
    const firstY = Math.ceil((view.y - 1e-9) / gridStep) * gridStep;
    const originX = (firstX - view.x) * scale;
    const originY = (firstY - view.y) * scale;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.applyRotation(ctx, originPx, rotation);

    // 1. 网格贴图平铺：贴图左 / 上边线落在每格边界上
    if (this.gridPattern && stepPx > 1) {
      const tile = this.art.grid;
      const tileScale = stepPx / tile.width;
      ctx.save();
      ctx.translate(originX, originY);
      ctx.scale(tileScale, tileScale);
      ctx.fillStyle = this.gridPattern;
      ctx.fillRect(
        -tile.width,
        -tile.height,
        Math.ceil((width - originX) / tileScale) + tile.width * 2,
        Math.ceil((height - originY) / tileScale) + tile.height * 2,
      );
      ctx.restore();
    }

    // 2. 主网格线（每 5 格）
    ctx.save();
    ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.gridMajor, 0.28);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = firstX; gx <= view.x + layout.viewWidth + 1e-9; gx += gridStep) {
      const index = Math.round(gx / gridStep);
      if (Math.abs(index) % 5 !== 0) continue;
      const x = Math.round((gx - view.x) * scale) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let gy = firstY; gy <= view.y + layout.viewHeight + 1e-9; gy += gridStep) {
      const index = Math.round(gy / gridStep);
      if (Math.abs(index) % 5 !== 0) continue;
      const y = Math.round((gy - view.y) * scale) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  /** 以玩家为圆心的等距距离环（虚线） */
  private drawRangeRings(ctx: CanvasRenderingContext2D, originPx: Point, layout: MinimapLayout): void {
    const maxR = Math.hypot(layout.width, layout.height) / layout.scale;
    ctx.save();
    ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.gridLine, 0.14);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const r of RADAR_RANGE_RINGS) {
      if (r > maxR) break;
      ctx.beginPath();
      ctx.arc(originPx.x, originPx.y, r * layout.scale, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 雷达扫描：旋转绘制扫描扇面贴图（余晖 + 前沿扫描线 + 前端光点） */
  private drawSweep(ctx: CanvasRenderingContext2D, originPx: Point, bearing: number, layout: MinimapLayout): void {
    let range = 0;
    const corners: readonly (readonly [number, number])[] = [
      [0, 0],
      [layout.width, 0],
      [0, layout.height],
      [layout.width, layout.height],
    ];
    for (const [cx, cy] of corners) {
      range = Math.max(range, Math.hypot(cx - originPx.x, cy - originPx.y));
    }
    range += 4;

    // 贴图有效半径（effectiveRadius）对应绘制半径 range
    const half = (range * MINIMAP_SWEEP_ART.size) / 2 / MINIMAP_SWEEP_ART.effectiveRadius;
    ctx.save();
    ctx.translate(originPx.x, originPx.y);
    ctx.rotate(bearing);
    ctx.drawImage(this.art.sweep, -half, -half, half * 2, half * 2);
    ctx.restore();
  }

  /** 雷达原点准星：贴在玩家位置下方的美术准星贴图 */
  private drawReticle(ctx: CanvasRenderingContext2D, originPx: Point): void {
    const size = MINIMAP_RUNTIME_ICON_SIZES.reticle * this.iconScale;
    ctx.save();
    ctx.globalAlpha = 0.62;
    ctx.drawImage(this.art.reticle, originPx.x - size / 2, originPx.y - size / 2, size, size);
    ctx.restore();
  }

  private drawBaseMarker(
    ctx: CanvasRenderingContext2D,
    base: MinimapBaseMarker,
    side: 'player' | 'enemy',
    layout: MinimapLayout,
    view: MinimapCameraRect,
  ): void {
    const p = worldToMinimap(base.x, base.y, layout, view.x, view.y);
    if (p.x < 0 || p.y < 0 || p.x > layout.width || p.y > layout.height) return;
    const st = this.radar.contact(side === 'player' ? CONTACT_PLAYER_BASE : CONTACT_ENEMY_BASE);
    const glow = st?.glow ?? 0;
    const pingAge = st?.pingAge ?? Number.POSITIVE_INFINITY;
    const cx = p.x;
    const cy = p.y;
    const k = this.iconScale;
    const size = MINIMAP_RUNTIME_ICON_SIZES.base * k;

    // 基地信标贴图（存活时随回波亮度提亮；已毁时压暗）
    ctx.save();
    ctx.globalAlpha = base.alive ? 0.72 + 0.28 * glow : 0.42;
    ctx.drawImage(side === 'player' ? this.art.basePlayer : this.art.baseEnemy, cx - size / 2, cy - size / 2, size, size);
    ctx.restore();

    if (base.alive) {
      paintMinimapBaseHealthBar(ctx, cx, cy + 8.5 * k, 15 * k, base.hpRatio, side);
      this.drawPingSprite(ctx, cx, cy, pingAge, side === 'player' ? this.art.pingPlayer : this.art.pingEnemy);
    } else {
      // 已毁：暗灰叉
      const r = 3.5 * k;
      ctx.save();
      ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.neutral, 0.85);
      ctx.lineWidth = 1.2 * Math.min(1.6, k);
      ctx.beginPath();
      ctx.moveTo(cx - r, cy - r);
      ctx.lineTo(cx + r, cy + r);
      ctx.moveTo(cx + r, cy - r);
      ctx.lineTo(cx - r, cy + r);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawEnemy(
    ctx: CanvasRenderingContext2D,
    enemy: MinimapTankMarker,
    layout: MinimapLayout,
    view: MinimapCameraRect,
    contactId = CONTACT_ENEMY,
  ): void {
    // 不在视野内不显示（贴边也不显示）
    const p = worldToMinimap(enemy.x, enemy.y, layout, view.x, view.y);
    if (p.x < 0 || p.y < 0 || p.x > layout.width || p.y > layout.height) return;
    const st = this.radar.contact(contactId);
    const glow = st?.glow ?? 0;
    const pingAge = st?.pingAge ?? Number.POSITIVE_INFINITY;
    const cx = p.x;
    const cy = p.y;
    const k = this.iconScale;
    const size = MINIMAP_RUNTIME_ICON_SIZES.enemy * k;

    if (!enemy.alive) {
      // 阵亡等待重生：暗红空心圆 + 十字
      ctx.save();
      ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.enemy, 0.5);
      ctx.lineWidth = 1.1 * Math.min(1.6, k);
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2 * k, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 2.2 * k, cy);
      ctx.lineTo(cx + 2.2 * k, cy);
      ctx.moveTo(cx, cy - 2.2 * k);
      ctx.lineTo(cx, cy + 2.2 * k);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // 裂菱贴图：回波越亮越清晰
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(enemy.hullAngle);
    ctx.globalAlpha = 0.42 + 0.58 * glow;
    ctx.drawImage(this.art.enemy, -size / 2, -size / 2, size, size);
    ctx.restore();
    this.drawPingSprite(ctx, cx, cy, pingAge, this.art.pingEnemy);
  }

  /** 友军 AI 标记：使用玩家箭头贴图，不画炮塔瞄准线（避免和玩家本人混淆） */
  private drawAlly(
    ctx: CanvasRenderingContext2D,
    ally: MinimapTankMarker,
    layout: MinimapLayout,
    view: MinimapCameraRect,
  ): void {
    if (!ally.alive) return;
    const raw = worldToMinimap(ally.x, ally.y, layout, view.x, view.y);
    if (raw.x < 0 || raw.y < 0 || raw.x > layout.width || raw.y > layout.height) return;
    const k = this.iconScale;
    const size = MINIMAP_RUNTIME_ICON_SIZES.player * k * 0.82;
    ctx.save();
    ctx.translate(raw.x, raw.y);
    ctx.rotate(ally.hullAngle);
    ctx.globalAlpha = 0.78;
    ctx.drawImage(this.art.player, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    player: MinimapPlayerMarker,
    layout: MinimapLayout,
    view: MinimapCameraRect,
  ): void {
    const raw = worldToMinimap(player.x, player.y, layout, view.x, view.y);
    const k = this.iconScale;
    const cx = clampRange(raw.x, 4, layout.width - 4);
    const cy = clampRange(raw.y, 4, layout.height - 4);
    ctx.save();
    if (!player.alive) {
      ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.playerLight, 0.6);
      ctx.lineWidth = 1.2 * Math.min(1.6, k);
      ctx.beginPath();
      ctx.arc(cx, cy, 3.6 * k, 0, TAU);
      ctx.stroke();
      ctx.restore();
      return;
    }
    // 炮塔瞄准方向细线
    ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.aim, 0.9);
    ctx.lineWidth = 1.2 * Math.min(1.6, k);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(player.turretAngle) * 10 * k, cy + Math.sin(player.turretAngle) * 10 * k);
    ctx.stroke();
    // 车体箭头贴图（随车体航向旋转）
    const size = MINIMAP_RUNTIME_ICON_SIZES.player * k;
    ctx.translate(cx, cy);
    ctx.rotate(player.hullAngle);
    ctx.drawImage(this.art.player, -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  /** 回波扩散环：按扩散进度缩放回波环贴图并淡出 */
  private drawPingSprite(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    pingAge: number,
    sprite: HTMLCanvasElement,
  ): void {
    const life = this.radar.pingRingLife;
    if (!(pingAge >= 0) || pingAge >= life) return;
    const t = pingAge / life;
    const start = MINIMAP_RUNTIME_ICON_SIZES.pingStartRadius * this.iconScale;
    const end = MINIMAP_RUNTIME_ICON_SIZES.pingEndRadius * this.iconScale;
    const radius = start + (end - start) * t;
    const size = (radius * MINIMAP_ART_MASTER) / MINIMAP_ART_GEOMETRY.pingRadius;
    ctx.save();
    ctx.globalAlpha = (1 - t) * 0.9;
    ctx.drawImage(sprite, cx - size / 2, cy - size / 2, size, size);
    ctx.restore();
  }
}
