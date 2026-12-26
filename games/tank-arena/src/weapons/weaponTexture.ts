/**
 * 四种武器的 2D 程序化贴图层
 *
 * 与底盘同一套“精密沙盘”视觉语言：
 * - 材质色板完全一致（结构暗部、机械件、陶瓷装甲、板甲阴影、高光、深接缝）；
 * - 内侧倒角高光 + 外圈深接缝，金属身管附加扁平方向高光/暗边表达圆柱体积（不堆渐变）；
 * - 所有尺寸都在 128 × 128 母版单位下定义，输出可任意缩放；
 * - 只画武器本体与防盾/夹环，不画炮塔外壳。
 *
 * 锚点：paintWeapon 的 (centerX, centerY) 即座圈旋转枢轴在画布上的像素位置；
 * renderWeaponCanvas 自动把枢轴放在母版 WEAPON_ANCHOR = (56, 64) 对应的像素处。
 */

import type { WeaponKind } from './types';
import {
  WEAPON_ANCHOR,
  WEAPON_MASTER_SIZE,
  WEAPON_MODELS,
  WEAPON_TEXTURE_SIZE,
  type WeaponBarrelSegment,
  type WeaponBox,
  type WeaponChannel,
  type WeaponModel,
  type WeaponTone,
  type WeaponPartGroup,
} from './weaponModel';

/** 固定材质色板（与底盘完全一致；brass 仅用于机枪弹链点缀） */
export const WEAPON_PALETTE = {
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  bore: '#050B16',
  brass: '#D8AE54',
  brassShade: '#9E7A32',
} as const;

export const WEAPON_TEXTURE_META = {
  masterSize: WEAPON_MASTER_SIZE,
  /** 座圈旋转枢轴在母版上的像素位置 */
  anchor: { x: WEAPON_ANCHOR[0], y: WEAPON_ANCHOR[1] },
  /** 烘焙贴图默认边长（2× 母版） */
  pixels: WEAPON_TEXTURE_SIZE,
  scale: WEAPON_TEXTURE_SIZE / WEAPON_MASTER_SIZE,
} as const;

export interface WeaponPaintOptions {
  /** 座圈枢轴在目标画布上的像素 X（默认母版锚点 × scale） */
  centerX?: number;
  /** 座圈枢轴在目标画布上的像素 Y */
  centerY?: number;
  /** 缩放：1 = 128 母版像素，2 = 256 像素 */
  scale?: number;
  /** 绕座圈枢轴旋转的弧度；0 表示炮口朝 +X */
  rotation?: number;
  /** 归一化后坐量 0–1：炮身组沿 -X 后坐 recoil × recoilTravel */
  recoil?: number;
  /** 是否绘制地面柔和投影，默认 true */
  shadow?: boolean;
}

export type WeaponRenderOptions = Omit<WeaponPaintOptions, 'centerX' | 'centerY' | 'scale'> & {
  /** 输出正方形画布边长（像素），默认 256 */
  pixelSize?: number;
};

export function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function rgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${clamp01(alpha)})`;
}

function toneColor(tone: WeaponTone): string {
  return WEAPON_PALETTE[tone];
}

function boxPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, w: number, h: number, r: number): void {
  const x = cx - w / 2;
  const y = cy - h / 2;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function polygonPath(ctx: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[], radius: number): void {
  const n = pts.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const d1x = p1[0] - p0[0];
    const d1y = p1[1] - p0[1];
    const d2x = p2[0] - p1[0];
    const d2y = p2[1] - p1[1];
    const l1 = Math.hypot(d1x, d1y) || 1;
    const l2 = Math.hypot(d2x, d2y) || 1;
    const rr = Math.min(radius, l1 / 2, l2 / 2);
    const sx = p1[0] - (d1x / l1) * rr;
    const sy = p1[1] - (d1y / l1) * rr;
    const ex = p1[0] + (d2x / l2) * rr;
    const ey = p1[1] + (d2y / l2) * rr;
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
    ctx.arcTo(p1[0], p1[1], ex, ey, rr);
  }
  ctx.closePath();
}

/**
 * 精密沙盘通用块体绘制：实色填充 → 内侧倒角高光（裁切描边）→ 可选圆柱方向明暗 → 深接缝外框
 */
function paintBevel(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  fill: string,
  options: { seamWidth?: number; highlightAlpha?: number } = {},
): void {
  const seamWidth = options.seamWidth ?? 2.0;
  const highlightAlpha = options.highlightAlpha ?? 0.42;

  ctx.save();
  pathFn();
  ctx.fillStyle = fill;
  ctx.fill();

  pathFn();
  ctx.clip();

  // 内侧一圈倒角高光
  pathFn();
  ctx.strokeStyle = rgba(WEAPON_PALETTE.highlight, highlightAlpha);
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.restore();

  pathFn();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = seamWidth;
  ctx.stroke();
}

/** 圆柱形金属/陶瓷件：内倒角 + 顶部扁平亮带 + 底部扁平暗带（无渐变） */
function paintCylindrical(
  ctx: CanvasRenderingContext2D,
  pathFn: () => void,
  fill: string,
  halfHeight: number,
  tone: WeaponTone,
): void {
  const dark = tone === 'mechanical' || tone === 'structure' || tone === 'mechanicalHi';
  ctx.save();
  pathFn();
  ctx.fillStyle = fill;
  ctx.fill();
  pathFn();
  ctx.clip();

  // 顶部受光条与底部背光条
  ctx.fillStyle = rgba(WEAPON_PALETTE.highlight, dark ? 0.22 : 0.46);
  ctx.fillRect(-500, -halfHeight, 1000, Math.max(0.9, halfHeight * 0.34));
  ctx.fillStyle = rgba(WEAPON_PALETTE.seam, dark ? 0.34 : 0.20);
  ctx.fillRect(-500, halfHeight - Math.max(1.0, halfHeight * 0.36), 1000, Math.max(1.0, halfHeight * 0.36) + 2);

  // 内倒角细高光后，再压一条顺轴亮带保证金属反光清晰
  pathFn();
  ctx.strokeStyle = rgba(WEAPON_PALETTE.highlight, dark ? 0.28 : 0.5);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = rgba(WEAPON_PALETTE.highlight, dark ? 0.24 : 0.4);
  ctx.fillRect(-500, -halfHeight * 0.58, 1000, Math.max(0.9, halfHeight * 0.26));
  ctx.restore();

  pathFn();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

function paintBox(ctx: CanvasRenderingContext2D, b: WeaponBox): void {
  const path = () => boxPath(ctx, b.x, b.y, b.w, b.h, b.r);
  const alpha = b.tone === 'ceramic' ? 0.62 : b.tone === 'ceramicShade' ? 0.34 : 0.24;
  paintBevel(ctx, path, toneColor(b.tone), {
    seamWidth: b.w < 5 || b.h < 4 ? 1.3 : 2.0,
    highlightAlpha: alpha,
  });
}

function paintChannel(ctx: CanvasRenderingContext2D, c: WeaponChannel): void {
  const cx = (c.fromX + c.toX) / 2;
  const w = c.toX - c.fromX;
  const h = c.halfWidth * 2;
  paintCylindrical(
    ctx,
    () => boxPath(ctx, cx, c.y, w, h, c.halfWidth * 0.85),
    toneColor(c.tone),
    c.halfWidth,
    c.tone,
  );
  // 中段固定箍线
  ctx.strokeStyle = rgba(WEAPON_PALETTE.seam, 0.65);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(cx, c.y - c.halfWidth + 0.5);
  ctx.lineTo(cx, c.y + c.halfWidth - 0.5);
  ctx.stroke();
}

function paintBarrelSegment(ctx: CanvasRenderingContext2D, s: WeaponBarrelSegment): void {
  const pts: Array<readonly [number, number]> = [
    [s.fromX, -s.halfWidthStart],
    [s.toX, -s.halfWidthEnd],
    [s.toX, s.halfWidthEnd],
    [s.fromX, s.halfWidthStart],
  ];
  paintCylindrical(ctx, () => polygonPath(ctx, pts, 0.85), toneColor(s.tone), s.halfWidthStart, s.tone);
}

function paintBand(ctx: CanvasRenderingContext2D, x: number, halfHeight: number, width: number): void {
  paintBevel(ctx, () => boxPath(ctx, x, 0, width, halfHeight * 2, 0.5), WEAPON_PALETTE.mechanical, {
    seamWidth: 1.4,
    highlightAlpha: 0.34,
  });
  ctx.fillStyle = rgba(WEAPON_PALETTE.highlight, 0.28);
  ctx.fillRect(x - width * 0.28, -halfHeight + 0.8, Math.max(0.6, width * 0.18), halfHeight * 2 - 1.6);
}

function paintRivet(ctx: CanvasRenderingContext2D, x: number, y: number, radius = 1.15): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = WEAPON_PALETTE.ceramicShade;
  ctx.fill();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 0.85;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x - radius * 0.24, y - radius * 0.24, radius * 0.36, 0, Math.PI * 2);
  ctx.fillStyle = rgba(WEAPON_PALETTE.highlight, 0.75);
  ctx.fill();
}

function paintGroundShadow(ctx: CanvasRenderingContext2D, model: WeaponModel): void {
  let minX = model.mantlet.fromX - 10;
  for (const b of model.boxes) minX = Math.min(minX, b.x - b.w / 2);
  const maxX = model.muzzle[0];
  const cx = (minX + maxX) * 0.5;
  const rx = (maxX - minX) * 0.52;
  const ry = Math.max(model.mantlet.halfHeight, model.size.width * 0.5) * 0.85 + 3;
  ctx.save();
  ctx.translate(cx, 1.5);
  ctx.scale(rx / ry, 1);
  const grad = ctx.createRadialGradient(0, 0, ry * 0.25, 0, 0, ry);
  grad.addColorStop(0, 'rgba(3, 8, 18, 0.44)');
  grad.addColorStop(0.7, 'rgba(3, 8, 18, 0.22)');
  grad.addColorStop(1, 'rgba(3, 8, 18, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, ry, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 身管在指定局部 X 处的半宽（用于计算炮根套环尺寸） */
function barrelHalfWidthAt(model: WeaponModel, x: number): number {
  let result = 2;
  for (const s of model.barrels) {
    if (x >= s.fromX - 0.01 && x <= s.toX + 0.01) {
      const t = (x - s.fromX) / Math.max(1e-6, s.toX - s.fromX);
      result = s.halfWidthStart + (s.halfWidthEnd - s.halfWidthStart) * t;
      break;
    }
  }
  return result;
}

function paintMantlet(ctx: CanvasRenderingContext2D, model: WeaponModel): void {
  const m = model.mantlet;
  const path = (pad = 0) =>
    boxPath(
      ctx,
      (m.fromX + m.toX) / 2,
      0,
      m.toX - m.fromX + pad * 2,
      m.halfHeight * 2 + pad * 2,
      m.radius + pad,
    );

  if (m.heavyRim) {
    // 外扩叠甲边：先深沟槽再陶瓷层，形成厚装甲外沿
    path(2.2);
    ctx.strokeStyle = WEAPON_PALETTE.seam;
    ctx.lineWidth = 4.8;
    ctx.lineJoin = 'round';
    ctx.stroke();
    path(2.2);
    ctx.strokeStyle = WEAPON_PALETTE.ceramicShade;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  const alpha = m.tone === 'ceramic' ? 0.62 : 0.36;
  paintBevel(ctx, () => path(0), toneColor(m.tone), { seamWidth: 2.3, highlightAlpha: alpha });

  // 防盾后缘折线分缝（结构细节）
  ctx.strokeStyle = rgba(WEAPON_PALETTE.seam, 0.55);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(m.fromX + 3.4, -m.halfHeight + 1.6);
  ctx.lineTo(m.fromX + 3.4, m.halfHeight - 1.6);
  ctx.stroke();

  // 炮根套环（固定在防盾前端，身管在其内部滑动）
  const exitHalf = barrelHalfWidthAt(model, m.toX);
  const collarH = exitHalf + 1.35;
  const collarX = m.toX - 0.6;
  paintCylindrical(
    ctx,
    () => boxPath(ctx, collarX, 0, 3.6, collarH * 2, 0.9),
    WEAPON_PALETTE.mechanicalHi,
    collarH,
    'mechanicalHi',
  );
}

function paintMuzzleDevice(ctx: CanvasRenderingContext2D, model: WeaponModel): void {
  const d = model.muzzleDevice;
  const cx = (d.fromX + d.toX) / 2;
  const w = d.toX - d.fromX;
  const fill =
    d.style === 'compensator'
      ? WEAPON_PALETTE.mechanicalHi
      : d.style === 'heavy'
        ? WEAPON_PALETTE.ceramicShade
        : WEAPON_PALETTE.mechanical;
  const tone: WeaponTone = d.style === 'heavy' ? 'ceramicShade' : 'mechanicalHi';

  paintCylindrical(
    ctx,
    () => boxPath(ctx, cx, 0, w, d.halfHeight * 2, d.radius),
    fill,
    d.halfHeight,
    tone,
  );

  // 侧向泄气孔 / 腔室槽（上下对称），边距随装置长度比例收缩
  const rearMargin = Math.min(1.8, w * 0.17);
  const frontMargin = Math.min(2.6, w * 0.25);
  const innerFrom = d.fromX + rearMargin;
  const innerTo = d.toX - frontMargin;
  if (d.style === 'compensator') {
    // 消焰助退器：两道窄环槽
    for (let i = 0; i < d.ports; i++) {
      const x = innerFrom + ((i + 1) / (d.ports + 1)) * (innerTo - innerFrom + 1.2) - 0.6;
      ctx.fillStyle = WEAPON_PALETTE.seam;
      ctx.fillRect(x - 0.45, -d.halfHeight + 0.4, 0.9, d.halfHeight * 2 - 0.8);
      ctx.fillStyle = rgba(WEAPON_PALETTE.highlight, 0.45);
      ctx.fillRect(x - 1.05, -d.halfHeight + 0.6, 0.45, d.halfHeight * 2 - 1.2);
    }
  } else {
    const span = Math.max(1.2, innerTo - innerFrom);
    const portCount = Math.max(1, d.ports);
    const slotLen = Math.max(0.8, (span - 0.9 * (portCount - 1)) / portCount);
    const depth = Math.max(0.7, Math.min(d.style === 'heavy' ? 3.6 : 2.4, d.halfHeight * 0.36));
    for (let i = 0; i < portCount; i++) {
      const sx = innerFrom + slotLen / 2 + i * (slotLen + 0.9);
      for (const side of [-1, 1]) {
        const sy = side * (d.halfHeight - depth / 2 - 0.45);
        boxPath(ctx, sx, sy, slotLen, depth, 0.4);
        ctx.fillStyle = WEAPON_PALETTE.seam;
        ctx.fill();
      }
      // 气室间隔壁高光细线
      const bx = innerFrom + ((i + 1) * span) / portCount - 0.2;
      if (i < portCount - 1) {
        ctx.strokeStyle = rgba(WEAPON_PALETTE.seam, 0.8);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(bx, -d.halfHeight + 1);
        ctx.lineTo(bx, d.halfHeight - 1);
        ctx.stroke();
      }
    }
    if (d.style === 'heavy') {
      // 重型双室制退器中间加强隔板
      const mid = cx - 0.2;
      ctx.strokeStyle = WEAPON_PALETTE.seam;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mid, -d.halfHeight + 0.8);
      ctx.lineTo(mid, d.halfHeight - 0.8);
      ctx.stroke();
    }
  }

  // 炮口端面机加工钢环 + 深色膛孔（略微内缩，不越出炮口端面）
  const boreR = model.boreDiameter / 2;
  const ringOuter = boreR + (boreR > 2.5 ? 1.2 : 0.9);
  const bx = d.toX - ringOuter - 0.15;

  ctx.beginPath();
  ctx.arc(bx, 0, ringOuter, 0, Math.PI * 2);
  ctx.fillStyle = WEAPON_PALETTE.mechanicalLight;
  ctx.fill();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 钢环内侧细倒角弧光
  ctx.beginPath();
  ctx.arc(bx, 0, ringOuter - 0.45, Math.PI * 0.9, Math.PI * 1.7);
  ctx.strokeStyle = rgba(WEAPON_PALETTE.highlight, 0.5);
  ctx.lineWidth = 0.6;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(bx, 0, boreR, 0, Math.PI * 2);
  ctx.fillStyle = WEAPON_PALETTE.bore;
  ctx.fill();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 0.6;
  ctx.stroke();
}

function paintVents(ctx: CanvasRenderingContext2D, model: WeaponModel, recoilShift: number): void {
  const v = model.vents;
  if (!v) return;
  ctx.save();
  ctx.translate(-recoilShift, 0);
  const r = v.radius;
  for (let i = 0; i < v.count; i++) {
    const x = v.fromX + ((v.toX - v.fromX) * i) / Math.max(1, v.count - 1);
    for (const y of v.rows) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = WEAPON_PALETTE.seam;
      ctx.fill();
      ctx.strokeStyle = rgba(WEAPON_PALETTE.highlight, 0.5);
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function paintAmmo(ctx: CanvasRenderingContext2D, model: WeaponModel, recoilShift: number): void {
  const a = model.ammo;
  if (!a) return;
  ctx.save();
  ctx.translate(-recoilShift, 0);

  const boxTop = a.box.y - a.box.h / 2;
  const chuteH = Math.max(2.5, boxTop - a.beltY + 2.2);
  boxPath(ctx, a.beltFromX + ((a.beltCount - 1) * a.beltPitch) / 2, a.beltY, a.beltCount * a.beltPitch, chuteH, 0.8);
  ctx.fillStyle = WEAPON_PALETTE.mechanical;
  ctx.fill();

  // 弹箱本体
  paintBox(ctx, a.box);

  // 弹链黄铜弹壳（在机匣与弹箱之间露出）
  for (let i = 0; i < a.beltCount; i++) {
    const x = a.beltFromX + i * a.beltPitch;
    boxPath(ctx, x, a.beltY, 1.35, 2.8, 0.4);
    ctx.fillStyle = WEAPON_PALETTE.brass;
    ctx.fill();
    ctx.strokeStyle = WEAPON_PALETTE.seam;
    ctx.lineWidth = 0.5;
    ctx.stroke();
    ctx.fillStyle = WEAPON_PALETTE.brassShade;
    ctx.fillRect(x - 0.5, a.beltY + 0.35, 1.0, 0.6);
  }

  // 弹箱盖卡扣（黄铜细条点缀）
  boxPath(ctx, a.box.x, a.box.y + 0.6, a.box.w * 0.42, 1.4, 0.4);
  ctx.fillStyle = WEAPON_PALETTE.brass;
  ctx.fill();
  ctx.strokeStyle = WEAPON_PALETTE.seam;
  ctx.lineWidth = 0.6;
  ctx.stroke();

  ctx.restore();
}

function paintSights(ctx: CanvasRenderingContext2D, model: WeaponModel, recoilShift: number): void {
  for (const s of model.sights) {
    ctx.save();
    if (s.group === 'recoil') ctx.translate(-recoilShift, 0);
    paintBevel(ctx, () => boxPath(ctx, s.x, s.y, s.w, s.h, 0.5), WEAPON_PALETTE.mechanical, {
      seamWidth: 1.0,
      highlightAlpha: 0.35,
    });
    ctx.fillStyle = WEAPON_PALETTE.highlight;
    ctx.fillRect(s.x - 0.3, s.y - s.h / 2 + 0.4, 0.6, 0.8);
    ctx.restore();
  }
}

function paintRivets(ctx: CanvasRenderingContext2D, model: WeaponModel, group: WeaponPartGroup, recoilShift: number): void {
  for (const [x, y, g] of model.rivets) {
    if (g !== group) continue;
    ctx.save();
    if (g === 'recoil') ctx.translate(-recoilShift, 0);
    paintRivet(ctx, x, y, model.id === 'heavy-cannon' ? 1.4 : 1.1);
    ctx.restore();
  }
}

function paintWeaponModel(
  ctx: CanvasRenderingContext2D,
  model: WeaponModel,
  options: WeaponPaintOptions,
): void {
  const recoil = clamp01(options.recoil ?? 0);
  const recoilShift = recoil * model.recoilTravel;

  if (options.shadow !== false) paintGroundShadow(ctx, model);

  // 1. 固定导筒 / 托架（后层，防盾会盖住其伸入端）
  for (const c of model.channels) {
    if (c.group === 'fixed') paintChannel(ctx, c);
  }

  // 2. 固定低层座块（耳轴、支架等）
  for (const b of model.boxes) {
    if (b.group === 'fixed') paintBox(ctx, b);
  }

  // 3. 后坐组：炮尾、复进机杆、身管、箍环（随 recoil 一起平移）
  ctx.save();
  ctx.translate(-recoilShift, 0);
  for (const b of model.boxes) {
    if (b.group === 'recoil') paintBox(ctx, b);
  }
  for (const c of model.channels) {
    if (c.group === 'recoil') paintChannel(ctx, c);
  }
  for (const s of model.barrels) {
    paintBarrelSegment(ctx, s);
  }
  for (const band of model.bands) {
    if (band.group === 'recoil') paintBand(ctx, band.x, band.halfHeight, band.width);
  }
  ctx.restore();

  // 4. 散热孔（位于枪管护筒表面，随后坐移动）
  paintVents(ctx, model, recoilShift);

  // 5. 固定防盾 / 夹环（画在后坐组上层，遮挡炮尾前端与身管根部，消除后坐缝隙）
  paintMantlet(ctx, model);

  // 6. 炮口装置（随后坐组平移）
  ctx.save();
  ctx.translate(-recoilShift, 0);
  paintMuzzleDevice(ctx, model);
  ctx.restore();

  // 7. 弹箱弹链、准星、铆钉
  paintAmmo(ctx, model, recoilShift);
  paintSights(ctx, model, recoilShift);
  paintRivets(ctx, model, 'recoil', recoilShift);
  paintRivets(ctx, model, 'fixed', 0);
}

/**
 * 在给定 2D 上下文里绘制一把武器。
 * (centerX, centerY) 为座圈枢轴像素位置；rotation 绕枢轴旋转；recoil 为 0–1 后坐量。
 */
export function paintWeapon(
  ctx: CanvasRenderingContext2D,
  id: WeaponKind,
  options: WeaponPaintOptions = {},
): void {
  const model = WEAPON_MODELS[id];
  const scale = options.scale ?? 1;
  const centerX = options.centerX ?? WEAPON_ANCHOR[0] * scale;
  const centerY = options.centerY ?? WEAPON_ANCHOR[1] * scale;

  ctx.save();
  ctx.translate(centerX, centerY);
  if (options.rotation) ctx.rotate(options.rotation);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  paintWeaponModel(ctx, model, options);
  ctx.restore();
}

/** 渲染一张透明底武器贴图（浏览器环境），返回画布 */
export function renderWeaponCanvas(
  id: WeaponKind,
  options: WeaponRenderOptions = {},
): HTMLCanvasElement {
  const { pixelSize = WEAPON_TEXTURE_SIZE, ...paintOptions } = options;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  const unit = pixelSize / WEAPON_MASTER_SIZE;
  paintWeapon(ctx, id, {
    ...paintOptions,
    centerX: WEAPON_ANCHOR[0] * unit,
    centerY: WEAPON_ANCHOR[1] * unit,
    scale: unit,
  });
  return canvas;
}
