/**
 * 操控展示台地图视角（纯逻辑，无 DOM 依赖）：
 * - 鼠标滚轮缩放范围 1.0×（全图）～ 2.4×（局部跟随），每次滚轮档位按 1.18 倍步进，防止过度放大丢失战场态势；
 * - 放大后镜头平滑跟随坦克，并把视野钳制在地图边界内，不露出地图外黑边；
 * - 坦克静止、停火且没有操作输入一段时间后，镜头自动平滑回到全图；期间恢复操作会取消自动回退并保持当前倍率；
 * - 刚操作过滚轮后有一段保护时间，不会刚放大就被立刻收回。
 *
 * 坐标约定：世界坐标使用画布逻辑像素（1.0× 时整张地图为 worldW × worldH），相机 x/y 为视野中心。
 */

export interface ArenaCameraConfig {
  minZoom: number;
  maxZoom: number;
  wheelStep: number;
  /** 每个滚轮档位累计的 deltaY 阈值（Chrome 一格约 100） */
  wheelThreshold: number;
  /** 坦克静止后等待多少秒自动回到全图 */
  autoReturnDelay: number;
  /** 滚轮操作后的保护时间（秒），期间不计入静止等待 */
  wheelHold: number;
  /** 手动缩放平滑速率 */
  zoomLerp: number;
  /** 自动回到全图的平滑速率（比手动缩放更舒缓） */
  returnLerp: number;
  /** 镜头跟随坦克的平滑速率 */
  followLerp: number;
}

export const ARENA_CAMERA_CONFIG: ArenaCameraConfig = {
  minZoom: 1,
  maxZoom: 2.4,
  wheelStep: 1.18,
  wheelThreshold: 100,
  autoReturnDelay: 2.8,
  wheelHold: 1.2,
  zoomLerp: 14,
  returnLerp: 6,
  followLerp: 12,
};

export interface ArenaCameraState {
  /** 当前平滑后的缩放倍率 */
  zoom: number;
  /** 目标缩放倍率（滚轮或自动回全图设置） */
  targetZoom: number;
  /** 当前视野中心（世界像素） */
  x: number;
  y: number;
  /** 坦克静止累计时间（秒） */
  idleTime: number;
  /** 滚轮保护时间剩余（秒） */
  wheelHold: number;
  /** 是否处于「静止自动回全图」过程 */
  autoReturning: boolean;
  /** 滚轮增量累计器 */
  wheelAccum: number;
}

export interface CameraViewport {
  zoom: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CameraUpdateOptions {
  worldW: number;
  worldH: number;
  /** 坦克世界像素坐标（跟随焦点） */
  focusX: number;
  focusY: number;
  /** 坦克是否处于移动 / 转炮 / 开火 / 有操作输入状态 */
  active: boolean;
  config?: ArenaCameraConfig;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function createArenaCamera(worldW: number, worldH: number): ArenaCameraState {
  return {
    zoom: 1,
    targetZoom: 1,
    x: worldW / 2,
    y: worldH / 2,
    idleTime: 0,
    wheelHold: 0,
    autoReturning: false,
    wheelAccum: 0,
  };
}

/** 立即重置为全图视野（用于重置车辆 / 切换底盘预设） */
export function resetArenaCamera(cam: ArenaCameraState, worldW: number, worldH: number): void {
  cam.zoom = 1;
  cam.targetZoom = 1;
  cam.x = worldW / 2;
  cam.y = worldH / 2;
  cam.idleTime = 0;
  cam.wheelHold = 0;
  cam.autoReturning = false;
  cam.wheelAccum = 0;
}

/** 请求平滑回到全图（点击缩放角标时使用；不会被坦克操作取消） */
export function requestArenaOverview(cam: ArenaCameraState, config: ArenaCameraConfig = ARENA_CAMERA_CONFIG): void {
  cam.targetZoom = config.minZoom;
  cam.idleTime = 0;
  cam.wheelHold = 0;
  cam.autoReturning = false;
  cam.wheelAccum = 0;
}

/**
 * 处理滚轮输入：按累计阈值逐档缩放；滚轮上滚（deltaY < 0）放大，下滚缩小。
 * 返回本次是否触发了至少一档缩放。
 */
export function applyArenaWheel(
  cam: ArenaCameraState,
  deltaY: number,
  config: ArenaCameraConfig = ARENA_CAMERA_CONFIG,
): boolean {
  if (!Number.isFinite(deltaY) || deltaY === 0) return false;
  const threshold = config.wheelThreshold;
  // 反向滚动时清掉上一方向的累计余量，保证「上一格、下一格」立刻回到原倍率
  if (cam.wheelAccum !== 0 && Math.sign(deltaY) !== Math.sign(cam.wheelAccum)) cam.wheelAccum = 0;
  cam.wheelAccum = clamp(cam.wheelAccum + deltaY, -threshold * 4, threshold * 4);

  let steps = 0;
  let dir = 0;
  while (Math.abs(cam.wheelAccum) >= threshold && steps < 4) {
    dir = cam.wheelAccum < 0 ? 1 : -1;
    cam.wheelAccum += dir * threshold;
    steps += 1;
  }
  if (steps === 0) return false;

  // 自动回全图途中再次滚轮：从当前实际倍率继续，避免目标倍率跳变
  if (cam.autoReturning) {
    cam.autoReturning = false;
    cam.targetZoom = cam.zoom;
  }
  const factor = dir > 0 ? config.wheelStep : 1 / config.wheelStep;
  for (let i = 0; i < steps; i += 1) {
    cam.targetZoom = clamp(cam.targetZoom * factor, config.minZoom, config.maxZoom);
  }
  cam.wheelHold = config.wheelHold;
  cam.idleTime = 0;
  return true;
}

/** 计算当前视野（世界像素）：始终钳制在地图范围内，1.0× 时正好覆盖整张地图 */
export function cameraViewport(
  cam: Pick<ArenaCameraState, 'zoom' | 'x' | 'y'>,
  worldW: number,
  worldH: number,
): CameraViewport {
  const zoom = Math.max(1e-3, cam.zoom);
  const width = worldW / zoom;
  const height = worldH / zoom;
  const halfW = width / 2;
  const halfH = height / 2;
  const cx = clamp(cam.x, halfW, worldW - halfW);
  const cy = clamp(cam.y, halfH, worldH - halfH);
  return { zoom, left: cx - halfW, top: cy - halfH, width, height };
}

/** 推进相机：处理静止自动回全图、缩放平滑、镜头跟随与边界钳制 */
export function updateArenaCamera(cam: ArenaCameraState, dt: number, opts: CameraUpdateOptions): void {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const cfg = opts.config ?? ARENA_CAMERA_CONFIG;
  const step = clamp(dt, 0, 0.1);

  cam.wheelHold = Math.max(0, cam.wheelHold - step);

  if (opts.active) {
    cam.idleTime = 0;
    if (cam.autoReturning) {
      // 自动回退途中坦克重新行动：取消自动回退并停留在当前倍率
      cam.autoReturning = false;
      cam.targetZoom = cam.zoom;
    }
  } else if (cam.autoReturning) {
    cam.idleTime = 0;
  } else if (cam.wheelHold > 0) {
    cam.idleTime = 0;
  } else if (cam.targetZoom > cfg.minZoom + 1e-4) {
    cam.idleTime += step;
    if (cam.idleTime >= cfg.autoReturnDelay) {
      cam.autoReturning = true;
      cam.targetZoom = cfg.minZoom;
    }
  }

  cam.targetZoom = clamp(cam.targetZoom, cfg.minZoom, cfg.maxZoom);
  const zoomRate = cam.autoReturning ? cfg.returnLerp : cfg.zoomLerp;
  const zoomDiff = cam.targetZoom - cam.zoom;
  if (Math.abs(zoomDiff) < 0.0015) {
    cam.zoom = cam.targetZoom;
  } else {
    cam.zoom += zoomDiff * (1 - Math.exp(-zoomRate * step));
  }
  if (cam.autoReturning && cam.zoom <= cfg.minZoom + 0.0015) {
    cam.zoom = cfg.minZoom;
    cam.autoReturning = false;
  }

  // 镜头跟随焦点，并钳制在地图边界内；全图倍率下固定回到地图中心
  const viewW = opts.worldW / cam.zoom;
  const viewH = opts.worldH / cam.zoom;
  const halfW = viewW / 2;
  const halfH = viewH / 2;
  let targetX = clamp(opts.focusX, halfW, opts.worldW - halfW);
  let targetY = clamp(opts.focusY, halfH, opts.worldH - halfH);
  if (cam.zoom <= cfg.minZoom + 1e-4) {
    targetX = opts.worldW / 2;
    targetY = opts.worldH / 2;
  }
  const follow = 1 - Math.exp(-cfg.followLerp * step);
  cam.x += (targetX - cam.x) * follow;
  cam.y += (targetY - cam.y) * follow;
  if (Math.abs(targetX - cam.x) < 0.05) cam.x = targetX;
  if (Math.abs(targetY - cam.y) < 0.05) cam.y = targetY;
}
