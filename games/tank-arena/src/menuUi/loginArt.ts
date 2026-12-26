/**
 * 登录界面美术层（menu.html · data-screen="login"）
 *
 * 只负责「美术」：
 * - 背景场景画布 #mn-login-art：工程网格 + 战术同心环 / 旋转刻度 + 慢转雷达扫描扇面 +
 *   远处敌方基地剪影 + 主视觉坦克（真实美术：车体 / 转动平台 / 雷达探测器 / 标准炮）+ 漂浮微粒；
 * - 通过 import './loginArt.css' 引入登录界面的卡片 / 输入框 / 按钮 / 徽记等视觉皮肤。
 *
 * 不包含登录流程与校验逻辑（由设计侧 / loginScreen.ts 负责）；本模块只读取 body[data-screen="login"] 判断是否绘制。
 */

import './loginArt.css';

import { CHASSIS_MODELS } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { paintWeapon } from '../weapons/weaponTexture';
import { paintDetectorOnPlatform } from '../detectorArt';
import { paintBase } from '../baseArt';
import { MINIMAP_ART_PALETTE, MINIMAP_SWEEP_ART } from '../minimapArt/minimapArtModel';
import { createMinimapArtTextures, rgbaColor } from '../minimapArt/minimapArtTexture';

/** 主视觉坦克配置（登录页固定展示：中型坦克 · 标准炮 · 雷达探测器） */
const HERO_CHASSIS = 'medium-tank' as const;
const HERO_WEAPON = 'standard-cannon' as const;
const HERO_DETECTOR = 'radar' as const;

/** 确定性伪随机 0..1（用于漂浮微粒，避免每帧抖动） */
function hash01(n: number): number {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

interface ArtTextures {
  sweep: HTMLCanvasElement;
}

let textures: ArtTextures | null = null;

function getTextures(): ArtTextures {
  if (!textures) {
    const all = createMinimapArtTextures();
    textures = { sweep: all.sweep };
  }
  return textures;
}

/**
 * 绘制一帧登录背景美术。
 * @param ctx 2D 上下文（调用方负责设置好 dpr 变换前的逻辑坐标系：这里以 setTransform(dpr,0,0,dpr,0,0) 绘制）
 * @param w 逻辑宽（CSS px）
 * @param h 逻辑高（CSS px）
 * @param dpr 设备像素比
 * @param time 秒
 */
function drawLoginBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  time: number,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (w < 40 || h < 40) return;

  const art = getTextures();

  // 1) 工程网格（48px 细格 + 每 4 格主刻度线）
  const gridStep = 48;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.055)';
  ctx.beginPath();
  for (let x = 0; x <= w; x += gridStep) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 0; y <= h; y += gridStep) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.09)';
  ctx.beginPath();
  for (let x = 0; x <= w; x += gridStep * 4) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 0; y <= h; y += gridStep * 4) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();

  const cx = w * 0.5;
  const cy = h * 0.57;
  const ringR = Math.min(w, h) * 0.52;

  // 2) 战术同心环 + 慢转刻度环
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.15)';
  ctx.beginPath();
  ctx.arc(0, 0, ringR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.18)';
  ctx.setLineDash([3, 7]);
  ctx.beginPath();
  ctx.arc(0, 0, ringR * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
  ctx.beginPath();
  ctx.arc(0, 0, ringR * 0.52, 0, Math.PI * 2);
  ctx.stroke();
  // 刻度
  ctx.rotate(time * 0.04);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
  for (let i = 0; i < 72; i += 1) {
    const a = (i / 72) * Math.PI * 2;
    const long = i % 6 === 0;
    const r0 = ringR - (long ? 14 : 7);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * ringR, Math.sin(a) * ringR);
    ctx.stroke();
  }
  ctx.restore();

  // 3) 雷达扫描扇面（小地图美术真实贴图，以战场中心慢速旋转）
  const sweepHalf = (ringR * MINIMAP_SWEEP_ART.size) / 2 / MINIMAP_SWEEP_ART.effectiveRadius;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(time * 0.42);
  ctx.globalAlpha = 0.5;
  ctx.drawImage(art.sweep, -sweepHalf, -sweepHalf, sweepHalf * 2, sweepHalf * 2);
  ctx.restore();

  // 4) 远处敌方基地剪影（战术目标 + 目标环）
  const baseX = w * 0.8;
  const baseY = h * 0.26;
  const baseScale = Math.max(0.55, Math.min(1.15, w / 1400));
  ctx.save();
  ctx.globalAlpha = 0.42;
  paintBase(ctx, 'enemy', {
    centerX: baseX,
    centerY: baseY,
    scale: baseScale,
    rotation: Math.PI,
    turretAngle: Math.PI + 0.22 * Math.sin(time * 0.5),
    glowPulse: 0.5 + 0.25 * Math.sin(time * 2.2),
  });
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.enemy, 0.34);
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.arc(baseX, baseY, 96 * baseScale + 16, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 5) 主视觉坦克（真实美术：车体 → 转动平台 → 雷达探测器 → 标准炮）
  const tankX = w * 0.5;
  const tankY = h * 0.75;
  const tankScale = Math.max(1.9, Math.min(3.6, Math.min(w, h) * 0.0044 + w * 0.0006));

  // 坦克与远处基地之间的战术瞄准虚线
  ctx.save();
  ctx.strokeStyle = rgbaColor(MINIMAP_ART_PALETTE.aim, 0.22);
  ctx.lineWidth = 1.2;
  ctx.setLineDash([6, 7]);
  ctx.beginPath();
  ctx.moveTo(tankX, tankY);
  ctx.lineTo(baseX, baseY);
  ctx.stroke();
  ctx.restore();

  // 地面柔光
  const haloR = 84 * tankScale;
  const halo = ctx.createRadialGradient(tankX, tankY, 12, tankX, tankY, haloR);
  halo.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
  halo.addColorStop(0.55, 'rgba(56, 189, 248, 0.06)');
  halo.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(tankX, tankY, haloR, 0, Math.PI * 2);
  ctx.fill();

  const model = CHASSIS_MODELS[HERO_CHASSIS];
  const iface = model.interfaces[0];
  const pivotX = tankX + iface.x * tankScale;
  const pivotY = tankY + iface.y * tankScale;
  const weaponAngle = -0.2 + 0.17 * Math.sin(time * 0.7);
  const detectorGlow = 0.62 + 0.38 * Math.sin(time * 3.2);

  paintChassis(ctx, HERO_CHASSIS, {
    centerX: tankX,
    centerY: tankY,
    scale: tankScale,
    rotation: 0,
    includePlatform: false,
  });
  paintTurretPlatform(ctx, HERO_CHASSIS, {
    centerX: tankX,
    centerY: tankY,
    scale: tankScale,
    rotation: 0,
    platformRotation: 0,
  });
  paintDetectorOnPlatform(ctx, HERO_CHASSIS, HERO_DETECTOR, {
    centerX: tankX,
    centerY: tankY,
    scale: tankScale,
    rotation: 0,
    platformRotation: 0,
    glow: detectorGlow,
  });
  paintWeapon(ctx, HERO_WEAPON, {
    centerX: pivotX,
    centerY: pivotY,
    scale: tankScale,
    rotation: weaponAngle,
    recoil: 0,
  });

  // 6) 漂浮微粒（战术沙盘尘埃）
  ctx.save();
  for (let i = 0; i < 26; i += 1) {
    const baseX0 = hash01(i + 1) * w;
    const speed = 5 + hash01(i + 40) * 9;
    const baseY0 = hash01(i + 80) * h;
    const py = (((baseY0 - time * speed) % h) + h) % h;
    const twinkle = 0.22 + 0.24 * (0.5 + 0.5 * Math.sin(time * 1.3 + i * 1.7));
    const r = 0.8 + hash01(i + 120) * 1.1;
    ctx.fillStyle = `rgba(186, 230, 253, ${twinkle.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(baseX0, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 初始化登录背景美术：自适应画布尺寸并在登录页激活时持续绘制。
 * 可重复调用（幂等）；缺少 #mn-login-art 时静默跳过。
 */
export function initLoginArt(): void {
  const canvas = document.getElementById('mn-login-art');
  if (!(canvas instanceof HTMLCanvasElement)) return;
  if (canvas.dataset.artBound === '1') return;
  canvas.dataset.artBound = '1';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let dpr = 1;
  let w = 0;
  let h = 0;

  const resize = (): boolean => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = rect.width;
    h = rect.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    return true;
  };

  window.addEventListener('resize', () => {
    if (document.body.dataset.screen === 'login') resize();
  });

  let last = 0;
  const frame = (now: number): void => {
    requestAnimationFrame(frame);
    if (document.body.dataset.screen !== 'login') {
      last = now;
      return;
    }
    if (now - last < 30) return; // ≈33fps 足够平滑，降低后台绘制开销
    last = now;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    if (Math.abs(rect.width - w) > 1 || Math.abs(rect.height - h) > 1 || canvas.width < 2) {
      if (!resize()) return;
    }
    drawLoginBackdrop(ctx, w, h, dpr, now / 1000);
  };
  requestAnimationFrame(frame);
  (window as unknown as { __menuLoginArtReady?: boolean }).__menuLoginArtReady = true;
}
