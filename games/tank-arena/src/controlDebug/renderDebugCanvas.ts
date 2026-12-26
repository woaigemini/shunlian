/**
 * 按键操控调试：场地与转向仪 Canvas 绘制（几何调试图形，不含新美术资源）
 */

import type { TurretControlMode } from './bindings';
import type { CameraViewport } from './camera';
import { angleDifference, clamp, type RectObstacle } from './vehicleSim';

export interface RenderShell {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
}

export interface RenderSpark {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  size: number;
}

export interface RenderFloat {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  life: number;
  big: boolean;
}

export interface RenderTarget {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  respawnIn: number;
  defense: number;
}

export interface TrailPoint {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  age: number;
}

export interface TurretRenderPose {
  slotIndex: number;
  x: number;
  y: number;
  angle: number;
  radius: number;
  muzzleG: number;
  color: string;
  label: string;
  reloadRatio: number;
  overflow: boolean;
  weaponId: string | null;
  recoil?: number;
}

export interface TankRenderPose {
  x: number;
  y: number;
  hullAngle: number;
  hullV: number;
  hullOmega: number;
  leftTrackV: number;
  rightTrackV: number;
  trackGauge: number;
  hullLenG: number;
  compatible: boolean;
  /** 全部炮塔共用的转动平台（车体局部坐标：中心/半径，格；angle 为平台相对车体转角 rad） */
  platform?: { x: number; y: number; radius: number; angle: number };
  turrets: TurretRenderPose[];
}

export interface ArenaRenderInput {
  ctx: CanvasRenderingContext2D;
  dpr: number;
  width: number;
  height: number;
  cell: number;
  worldW: number;
  worldH: number;
  /** 地图相机视野（世界像素）：由 cameraViewport 计算，1.0× 时覆盖整张地图 */
  viewport: CameraViewport;
  walls: readonly RectObstacle[];
  interiorWalls: readonly RectObstacle[];
  spawn: { x: number; y: number };
  pose: TankRenderPose;
  trails: readonly TrailPoint[];
  trailMaxAge: number;
  shells: readonly RenderShell[];
  sparks: readonly RenderSpark[];
  floats: readonly RenderFloat[];
  targets: readonly RenderTarget[];
  turretMode: TurretControlMode;
  mouseX: number;
  mouseY: number;
  pointerInside: boolean;
  desiredTurretAngle: number | null;
  trackPhaseL: number;
  trackPhaseR: number;
  hullRadius: number;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

function drawTrackAssembly(
  ctx: CanvasRenderingContext2D,
  centerY: number,
  lenPx: number,
  thick: number,
  speed: number,
  phasePx: number,
): void {
  const top = centerY - thick / 2;
  const activeColor = speed > 0.08 ? '#38bdf8' : speed < -0.08 ? '#fbbf24' : '#64748b';
  ctx.save();
  roundRectPath(ctx, -lenPx / 2, top, lenPx, thick, 4);
  ctx.fillStyle = '#0e1726';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = activeColor;
  ctx.stroke();

  // 履带板节：随对应侧履带接地速度独立滚动
  ctx.beginPath();
  roundRectPath(ctx, -lenPx / 2, top, lenPx, thick, 4);
  ctx.clip();
  const spacing = 11;
  const offset = ((phasePx % spacing) + spacing) % spacing;
  ctx.strokeStyle = speed === 0 ? 'rgba(148,163,184,0.25)' : 'rgba(226,232,240,0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -lenPx / 2 - spacing + offset; x < lenPx / 2 + spacing; x += spacing) {
    ctx.moveTo(x, top + 1);
    ctx.lineTo(x, top + thick - 1);
  }
  ctx.stroke();
  ctx.restore();

  // 履带运动方向小箭头
  if (Math.abs(speed) > 0.08) {
    const dir = Math.sign(speed);
    ctx.save();
    ctx.strokeStyle = activeColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-6 * dir, centerY - 4);
    ctx.lineTo(2 * dir, centerY);
    ctx.lineTo(-6 * dir, centerY + 4);
    ctx.stroke();
    ctx.restore();
  }
}

function drawTurretShape(
  ctx: CanvasRenderingContext2D,
  t: TurretRenderPose,
  reloadColor = '#fbbf24',
): void {
  const r = t.radius;
  const barrelPx = t.muzzleG * 40;
  ctx.save();
  ctx.translate(t.x, t.y);
  ctx.rotate(t.angle);

  // 先画炮塔座圈底盘，再把炮管画在其上层，保证任何角度都能一眼看清炮口指向
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = '#1b2940';
  ctx.fill();
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = t.overflow ? '#fb7185' : t.color;
  if (t.overflow) ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  if (barrelPx > r * 0.5) {
    ctx.fillStyle = '#e2eefc';
    ctx.strokeStyle = '#0b1424';
    ctx.lineWidth = 1.6;
    const recoilPx = (t.recoil ?? 0) * 7;
    const start = -r * 0.25 - recoilPx;
    const tip = barrelPx - recoilPx;
    const len = tip - start;
    if (t.weaponId === 'machine-gun') {
      ctx.fillRect(start, -4.8, len, 3.4);
      ctx.fillRect(start, 1.4, len, 3.4);
      ctx.strokeRect(start, -4.8, len, 9.6);
    } else if (t.weaponId === 'heavy-cannon') {
      ctx.fillRect(start, -5.6, len, 11.2);
      ctx.strokeRect(start, -5.6, len, 11.2);
      ctx.fillRect(tip - 10, -8.5, 11, 17);
      ctx.strokeRect(tip - 10, -8.5, 11, 17);
    } else {
      const bw = t.weaponId === 'standard-cannon' ? 7 : 5.4;
      ctx.fillRect(start, -bw / 2, len, bw);
      ctx.strokeRect(start, -bw / 2, len, bw);
    }
    // 炮口亮色标记点：精确对应弹丸出膛位置
    ctx.fillStyle = t.color;
    ctx.beginPath();
    ctx.arc(tip, 0, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 炮塔中心帽（压在炮根上，保留槽位编号与旋转标识）
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(9, r * 0.52), 0, Math.PI * 2);
  ctx.fillStyle = '#142033';
  ctx.fill();
  ctx.strokeStyle = t.color;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (t.reloadRatio < 1) {
    ctx.beginPath();
    ctx.arc(0, 0, r + 4, -Math.PI / 2, -Math.PI / 2 + clamp(t.reloadRatio, 0, 1) * Math.PI * 2);
    ctx.strokeStyle = reloadColor;
    ctx.lineWidth = 2.6;
    ctx.stroke();
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t.label, 0, 0.5);
  ctx.restore();
}

export function renderArena(input: ArenaRenderInput): void {
  const { ctx, dpr, cell, width, height, viewport } = input;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#070e1a';
  ctx.fillRect(0, 0, width, height);

  // 相机变换：把世界像素映射到当前缩放/跟随视野（1.0× 时 left=top=0、zoom=1，等价于原全图渲染）
  const zoom = Math.max(1e-3, viewport.zoom);
  ctx.setTransform(
    dpr * zoom,
    0,
    0,
    dpr * zoom,
    -viewport.left * zoom * dpr,
    -viewport.top * zoom * dpr,
  );

  // 网格（1 格细线 + 5 格主线 + 坐标刻度）
  ctx.lineWidth = 1;
  for (let gx = 1; gx < input.worldW; gx += 1) {
    ctx.strokeStyle = gx % 5 === 0 ? 'rgba(148,163,184,0.13)' : 'rgba(148,163,184,0.05)';
    ctx.beginPath();
    ctx.moveTo(gx * cell, 0);
    ctx.lineTo(gx * cell, height);
    ctx.stroke();
  }
  for (let gy = 1; gy < input.worldH; gy += 1) {
    ctx.strokeStyle = gy % 5 === 0 ? 'rgba(148,163,184,0.13)' : 'rgba(148,163,184,0.05)';
    ctx.beginPath();
    ctx.moveTo(0, gy * cell);
    ctx.lineTo(width, gy * cell);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(148,163,184,0.45)';
  ctx.font = '10px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  for (let gx = 5; gx < input.worldW; gx += 5) ctx.fillText(`${gx}`, gx * cell + 3, 46);
  for (let gy = 5; gy < input.worldH; gy += 5) ctx.fillText(`${gy}`, 46, gy * cell + 3);

  // 出生点标记
  ctx.save();
  ctx.strokeStyle = 'rgba(56,189,248,0.28)';
  ctx.setLineDash([5, 5]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(input.spawn.x * cell, input.spawn.y * cell, input.hullRadius * cell * 1.35, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(56,189,248,0.5)';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('初始位置', input.spawn.x * cell, input.spawn.y * cell + input.hullRadius * cell * 1.35 + 14);
  ctx.restore();

  // 墙体
  for (const w of input.walls) {
    ctx.fillStyle = '#152238';
    ctx.fillRect(w.x * cell, w.y * cell, w.w * cell, w.h * cell);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(w.x * cell, w.y * cell, w.w * cell, w.h * cell);
    ctx.fillStyle = 'rgba(148,163,184,0.12)';
    ctx.fillRect(w.x * cell + 2, w.y * cell + 2, w.w * cell - 4, 4);
  }
  ctx.fillStyle = 'rgba(148,163,184,0.45)';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const w of input.interiorWalls) {
    ctx.fillText('掩体墙', (w.x + w.w / 2) * cell, (w.y + w.h / 2) * cell);
  }

  // 左右履带分离轨迹（便于直观看清两侧履带差速）
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 1; i < input.trails.length; i += 1) {
    const prev = input.trails[i - 1]!;
    const cur = input.trails[i]!;
    const a = clamp(1 - cur.age / input.trailMaxAge, 0, 1);
    if (a <= 0) continue;
    ctx.strokeStyle = `rgba(56,189,248,${(a * 0.55).toFixed(3)})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(prev.lx * cell, prev.ly * cell);
    ctx.lineTo(cur.lx * cell, cur.ly * cell);
    ctx.stroke();
    ctx.strokeStyle = `rgba(52,211,153,${(a * 0.55).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(prev.rx * cell, prev.ry * cell);
    ctx.lineTo(cur.rx * cell, cur.ry * cell);
    ctx.stroke();
  }
  ctx.restore();

  // 靶车
  for (const t of input.targets) {
    const px = t.x * cell;
    const py = t.y * cell;
    if (t.hp <= 0) {
      ctx.save();
      ctx.strokeStyle = 'rgba(251,113,133,0.5)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(px, py, 25, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fb7185';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`重生 ${t.respawnIn.toFixed(1)}s`, px, py);
      ctx.restore();
      continue;
    }

    ctx.save();
    ctx.translate(px, py);
    ctx.fillStyle = '#273449';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.6;
    roundRectPath(ctx, -27, -21, 54, 42, 6);
    ctx.fill();
    ctx.stroke();
    const aim = Math.atan2(input.pose.y - t.y, input.pose.x - t.x);
    ctx.rotate(aim);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(2, -3, 27, 6);
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const ratio = clamp(t.hp / t.maxHp, 0, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(px - 32, py - 38, 64, 6);
    ctx.fillStyle = ratio > 0.5 ? '#34d399' : ratio > 0.25 ? '#fbbf24' : '#fb7185';
    ctx.fillRect(px - 31, py - 37, 62 * ratio, 4);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '10px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(`HP ${Math.ceil(t.hp)} · DEF ${t.defense}`, px, py - 43);
  }

  // 炮塔瞄准辅助线（实际炮线 vs 期望方向）
  for (const t of input.pose.turrets) {
    const px = t.x * cell;
    const py = t.y * cell;
    if (input.turretMode === 'mouse') {
      if (input.pointerInside) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56,189,248,0.2)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(input.mouseX * cell, input.mouseY * cell);
        ctx.stroke();
        ctx.restore();
      }
      if (input.desiredTurretAngle !== null) {
        const ray = 3.4 * cell;
        ctx.save();
        ctx.strokeStyle = 'rgba(251,191,36,0.65)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(input.desiredTurretAngle) * ray, py + Math.sin(input.desiredTurretAngle) * ray);
        ctx.stroke();
        ctx.restore();
      }
    } else {
      // 双键模式不参考鼠标：画一条淡淡的当前炮线延长参考线帮助判断角度
      const ray = 5 * cell;
      ctx.save();
      ctx.strokeStyle = 'rgba(251,191,36,0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(t.angle) * ray, py + Math.sin(t.angle) * ray);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 直线曳光弹
  for (const sh of input.shells) {
    const sp = Math.hypot(sh.vx, sh.vy) || 1;
    const ux = sh.vx / sp;
    const uy = sh.vy / sp;
    const x = sh.x * cell;
    const y = sh.y * cell;
    ctx.strokeStyle = sh.color;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(x - ux * 16, y - uy * 16);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // 玩家底盘与左右履带（几何调试块）
  const pose = input.pose;
  const lenPx = pose.hullLenG * cell;
  const gaugePx = pose.trackGauge * cell;
  const trackThick = clamp(gaugePx * 0.24, 12, 22);
  ctx.save();
  ctx.translate(pose.x * cell, pose.y * cell);
  ctx.rotate(pose.hullAngle);

  // 车体中心参考轴虚线（方便对照炮塔偏离车头的角度）
  ctx.strokeStyle = 'rgba(56,189,248,0.25)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(lenPx * 0.95, 0);
  ctx.stroke();
  ctx.setLineDash([]);

  drawTrackAssembly(ctx, -gaugePx / 2, lenPx, trackThick, pose.leftTrackV, input.trackPhaseL);
  drawTrackAssembly(ctx, gaugePx / 2, lenPx, trackThick, pose.rightTrackV, input.trackPhaseR);

  // 左 / 右履带标识（L 青色对应左轨迹，R 翠绿对应右轨迹）
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#7dd3fc';
  ctx.fillText('L', -lenPx / 2 - 8, -gaugePx / 2);
  ctx.fillStyle = '#6ee7b7';
  ctx.fillText('R', -lenPx / 2 - 8, gaugePx / 2);

  const bodyLen = lenPx * 0.8;
  const bodyHalfW = Math.max(13, gaugePx / 2 - trackThick * 0.12);
  roundRectPath(ctx, -bodyLen / 2, -bodyHalfW, bodyLen, bodyHalfW * 2, 7);
  ctx.fillStyle = pose.compatible ? '#1d3b60' : '#43253c';
  ctx.fill();
  ctx.strokeStyle = pose.compatible ? '#38bdf8' : '#fb7185';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 车头三角标
  ctx.fillStyle = '#7dd3fc';
  ctx.beginPath();
  ctx.moveTo(bodyLen * 0.38, 0);
  ctx.lineTo(bodyLen * 0.2, -7);
  ctx.lineTo(bodyLen * 0.2, 7);
  ctx.closePath();
  ctx.fill();

  // 全部炮塔共用的转动平台（车体局部坐标：平台圆盘 + 朝向箭头，随平台转角整体回转）
  if (pose.platform) {
    const pf = pose.platform;
    ctx.save();
    ctx.translate(pf.x * cell, pf.y * cell);
    ctx.rotate(pf.angle);
    ctx.beginPath();
    ctx.arc(0, 0, pf.radius * cell, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56,189,248,0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56,189,248,0.55)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(pf.radius * cell, 0);
    ctx.lineTo(pf.radius * cell - 8, -4);
    ctx.lineTo(pf.radius * cell - 8, 4);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56,189,248,0.9)';
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // 车体碰撞半径细圈（调试可见）
  ctx.save();
  ctx.strokeStyle = 'rgba(56,189,248,0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(pose.x * cell, pose.y * cell, input.hullRadius * cell, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 炮塔（世界坐标独立绘制）与相对车体角度弧
  for (const t of pose.turrets) {
    const tx = t.x * cell;
    const ty = t.y * cell;
    const rel = angleDifference(t.angle, pose.hullAngle);
    if (Math.abs(rel) > 0.03) {
      ctx.save();
      ctx.strokeStyle = 'rgba(251,191,36,0.4)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(tx, ty, t.radius + 10, pose.hullAngle, t.angle, rel < 0);
      ctx.stroke();
      ctx.restore();
    }
    drawTurretShape(ctx, t);
  }

  // 鼠标准星
  if (input.turretMode === 'mouse' && input.pointerInside) {
    const mx = input.mouseX * cell;
    const my = input.mouseY * cell;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(mx, my, 9, 0, Math.PI * 2);
    ctx.moveTo(mx - 15, my);
    ctx.lineTo(mx + 15, my);
    ctx.moveTo(mx, my - 15);
    ctx.lineTo(mx, my + 15);
    ctx.stroke();
    ctx.restore();
  }

  // 火花与飘字
  for (const sp of input.sparks) {
    const a = clamp(1 - sp.age / sp.life, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x * cell, sp.y * cell, sp.size * (0.5 + a * 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const f of input.floats) {
    const a = clamp(1 - f.age / f.life, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = f.color;
    ctx.font = f.big ? 'bold 18px sans-serif' : 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(f.text, f.x * cell, (f.y - f.age * 1.1) * cell);
  }
  ctx.globalAlpha = 1;
}

export interface GaugeRenderInput {
  ctx: CanvasRenderingContext2D;
  dpr: number;
  width: number;
  height: number;
  hullAngle: number;
  turretAngle: number;
  hullV: number;
  leftTrackV: number;
  rightTrackV: number;
  maxSpeed: number;
  hullModeLabel: string;
  turretModeLabel: string;
}

export function renderGauge(input: GaugeRenderInput): void {
  const { ctx, dpr, width, height } = input;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const cx = width / 2;
  const cy = 112;
  const r = 88;

  ctx.fillStyle = 'rgba(7,14,26,0.85)';
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148,163,184,0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  for (let deg = 0; deg < 360; deg += 15) {
    const a = (deg * Math.PI) / 180;
    const major = deg % 90 === 0;
    const inner = r - (major ? 10 : 5);
    ctx.strokeStyle = major ? 'rgba(226,232,240,0.6)' : 'rgba(148,163,184,0.3)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(148,163,184,0.7)';
  ctx.font = '10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('0°', cx + r + 18, cy);
  ctx.fillText('90°', cx, cy + r + 18);
  ctx.fillText('180°', cx - r - 20, cy);
  ctx.fillText('-90°', cx, cy - r - 17);

  const rel = angleDifference(input.turretAngle, input.hullAngle);
  if (Math.abs(rel) > 0.01) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.56, input.hullAngle, input.turretAngle, rel < 0);
    ctx.strokeStyle = 'rgba(251,191,36,0.5)';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // 车体航向粗箭头
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(input.hullAngle);
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(r - 8, 0);
  ctx.lineTo(r - 26, -9);
  ctx.lineTo(r - 26, 9);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, -3, r - 22, 6);
  ctx.restore();

  // 炮塔指向粗箭头
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(input.turretAngle);
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(r + 4, 0);
  ctx.stroke();
  ctx.fillStyle = '#fde68a';
  ctx.beginPath();
  ctx.moveTo(r + 10, 0);
  ctx.lineTo(r - 2, -8);
  ctx.lineTo(r - 2, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#1b2940';
  ctx.beginPath();
  ctx.arc(cx, cy, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const drawBar = (y: number, label: string, value: number, color: string) => {
    const barX = 74;
    const barW = width - 158;
    const mid = barX + barW / 2;
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, 8, y + 4);
    ctx.fillStyle = 'rgba(148,163,184,0.12)';
    ctx.fillRect(barX, y - 5, barW, 10);
    ctx.fillStyle = color;
    const half = (clamp(Math.abs(value) / Math.max(0.1, input.maxSpeed), 0, 1)) * (barW / 2);
    ctx.fillRect(value >= 0 ? mid : mid - half, y - 5, half, 10);
    ctx.fillStyle = color;
    ctx.font = '11px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${value >= 0 ? '+' : ''}${value.toFixed(2)}`, width - 8, y + 4);
  };

  drawBar(224, '左履带', input.leftTrackV, '#38bdf8');
  drawBar(246, '右履带', input.rightTrackV, '#34d399');

  ctx.fillStyle = '#8fa0ba';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${input.hullModeLabel} · ${input.turretModeLabel}`, width / 2, height - 6);
}
