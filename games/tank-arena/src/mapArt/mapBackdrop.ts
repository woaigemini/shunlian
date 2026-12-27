/**
 * 战场外围模糊远景贴图（纯程序化，无外部美术资源）
 *
 * 用途：坦克开到地图边缘时，屏幕外不再是纯黑底色，而是同一张战场向远处延伸的失焦景象。
 *
 * 做法：
 * - 以地图底图为源，做 3×3 镜像拼贴：中心是地图本体，上下左右与四个角都是边缘像素的镜像，
 *   拼贴接缝处颜色连续，不会出现重复贴图的明显断裂；
 * - 整图做高斯模糊 + 轻度压暗，得到「远处失焦」的观感；
 * - 以低分辨率缩略图生成，运行时按世界坐标 1:1 铺在地图四周，内存占用与每帧绘制成本都很低。
 *
 * 同时提供地图边缘羽化工具：把底图四周的 alpha 渐隐，让清晰地图与模糊远景之间没有硬直的分界线，
 * 物理碰撞仍由 mapModel 的连续外边界（空气墙）负责。
 */

export interface MapBackdropOptions {
  /** 拼贴中心（地图本体）缩略图目标宽度（px），默认 420 */
  thumbnailWidth?: number;
  /** 远景高斯模糊半径（px），默认 14 */
  blurPx?: number;
  /** 压暗程度（0..1），默认 0.3 */
  dim?: number;
}

/** 生成 3×3 镜像拼贴：中心为地图本体，四周为边缘镜像（接缝处逐像素连续） */
function drawMirrored3x3(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  w: number,
  h: number,
): void {
  // 中心：地图本体
  ctx.drawImage(source, w, h, w, h);

  // 左右：水平镜像
  ctx.save();
  ctx.translate(w, h);
  ctx.scale(-1, 1);
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();

  ctx.save();
  ctx.translate(w * 3, h);
  ctx.scale(-1, 1);
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();

  // 上下：垂直镜像
  ctx.save();
  ctx.translate(w, h);
  ctx.scale(1, -1);
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();

  ctx.save();
  ctx.translate(w, h * 3);
  ctx.scale(1, -1);
  ctx.drawImage(source, 0, 0, w, h);
  ctx.restore();

  // 四个角：对角镜像
  const corners: Array<{ tx: number; ty: number }> = [
    { tx: w, ty: h },
    { tx: w * 3, ty: h },
    { tx: w, ty: h * 3 },
    { tx: w * 3, ty: h * 3 },
  ];
  for (const corner of corners) {
    ctx.save();
    ctx.translate(corner.tx, corner.ty);
    ctx.scale(-1, -1);
    ctx.drawImage(source, 0, 0, w, h);
    ctx.restore();
  }
}

/**
 * 生成地图外围的模糊远景贴图。
 *
 * 返回画布尺寸为「地图缩略图 × 3」，中心区域与地图世界坐标严格对齐：
 * 运行时把返回画布绘制到 `[-map.width, -map.height, map.width × 3, map.height × 3]` 即可。
 */
export function buildMapBackdrop(
  source: HTMLCanvasElement,
  opts: MapBackdropOptions = {},
): HTMLCanvasElement {
  const target = Math.max(24, Math.round(opts.thumbnailWidth ?? 420));
  const ratio = source.width / Math.max(1, source.height);
  const thumbW = Math.max(16, ratio >= 1 ? target : Math.round(target * ratio));
  const thumbH = Math.max(16, ratio >= 1 ? Math.round(target / ratio) : target);

  const merged = document.createElement('canvas');
  merged.width = thumbW * 3;
  merged.height = thumbH * 3;
  const mctx = merged.getContext('2d');
  if (!mctx) return source;
  drawMirrored3x3(mctx, source, thumbW, thumbH);

  const out = document.createElement('canvas');
  out.width = merged.width;
  out.height = merged.height;
  const octx = out.getContext('2d');
  if (!octx) return merged;
  octx.filter = `blur(${Math.max(0, opts.blurPx ?? 14)}px)`;
  octx.drawImage(merged, 0, 0);
  octx.filter = 'none';

  const dim = Math.min(0.8, Math.max(0, opts.dim ?? 0.3));
  if (dim > 0) {
    octx.fillStyle = `rgba(4, 8, 16, ${dim})`;
    octx.fillRect(0, 0, out.width, out.height);
  }
  return out;
}

/**
 * 构造四周 alpha 渐隐的遮罩：边缘全透明、向内 featherPx 不透明度渐升到 1。
 * solidInsetPx 为从边缘起保持完全透明的宽度（通常取玩家不可到达的边界区，避免雾化波及基地 / 可行驶区域）。
 */
export function createEdgeFeatherMask(
  width: number,
  height: number,
  featherPx: number,
  solidInsetPx = 0,
): HTMLCanvasElement | null {
  const f = Math.round(featherPx);
  if (f <= 1 || width <= 0 || height <= 0) return null;

  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const ctx = mask.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);

  // 用 destination-out 在四边挖出渐变：边缘完全挖空 → 向内侧逐渐保留
  ctx.globalCompositeOperation = 'destination-out';
  const horizontal = Math.min(f, width);
  const vertical = Math.min(f, height);
  const hold = Math.min(1, Math.max(0, solidInsetPx / f));

  const left = ctx.createLinearGradient(0, 0, horizontal, 0);
  left.addColorStop(0, 'rgba(0, 0, 0, 1)');
  left.addColorStop(hold, 'rgba(0, 0, 0, 1)');
  left.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = left;
  ctx.fillRect(0, 0, horizontal, height);

  const right = ctx.createLinearGradient(width - horizontal, 0, width, 0);
  right.addColorStop(0, 'rgba(0, 0, 0, 0)');
  right.addColorStop(1 - hold, 'rgba(0, 0, 0, 1)');
  right.addColorStop(1, 'rgba(0, 0, 0, 1)');
  ctx.fillStyle = right;
  ctx.fillRect(width - horizontal, 0, horizontal, height);

  const top = ctx.createLinearGradient(0, 0, 0, vertical);
  top.addColorStop(0, 'rgba(0, 0, 0, 1)');
  top.addColorStop(hold, 'rgba(0, 0, 0, 1)');
  top.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, width, vertical);

  const bottom = ctx.createLinearGradient(0, height - vertical, 0, height);
  bottom.addColorStop(0, 'rgba(0, 0, 0, 0)');
  bottom.addColorStop(1 - hold, 'rgba(0, 0, 0, 1)');
  bottom.addColorStop(1, 'rgba(0, 0, 0, 1)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, height - vertical, width, vertical);

  return mask;
}

/** 给静态地图底图应用四周羽化（原地修改画布 alpha） */
export function applyEdgeFeather(
  canvas: HTMLCanvasElement,
  featherPx: number,
  solidInsetPx = 0,
): void {
  if (featherPx <= 1) return;
  const ctx = canvas.getContext('2d');
  // 遮罩按最长边 1024 生成再拉伸：渐变平滑，同时避免为 4096+ 大底图再开一张全尺寸画布
  const scale = Math.min(1, 1024 / Math.max(1, Math.max(canvas.width, canvas.height)));
  const mask = createEdgeFeatherMask(
    Math.max(2, Math.round(canvas.width * scale)),
    Math.max(2, Math.round(canvas.height * scale)),
    featherPx * scale,
    solidInsetPx * scale,
  );
  if (!ctx || !mask) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
  ctx.restore();
}