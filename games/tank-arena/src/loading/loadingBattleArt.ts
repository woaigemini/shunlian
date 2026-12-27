/**
 * 加载界面战斗美术贴图（烘焙源）
 *
 * 设计目标：
 * - 为加载界面的「坦克互相开炮」实时演出提供一套专用贴图；
 * - 全部使用项目现有美术函数（paintChassis / paintTurretPlatform / paintWeapon）生成，
 *   与游戏内坦克保持同一套「精密沙盘」材质语言；
 * - 本文件只在开发期由 scripts/bake-loading-art.mjs 在浏览器中调用，
 *   运行时的加载界面只加载烘焙后的 WebP 贴图，不引入底盘 / 武器模块。
 *
 * 产物（public/assets/loading/）：
 * - tank-player.webp / tank-enemy.webp：玩家（钢青蓝中型坦克）与敌方（熔铜橙重型坦克）
 * - tank-player-wreck.webp / tank-enemy-wreck.webp：击毁残骸
 * - muzzle-flash.webp：炮口火光
 * - shell.webp：穿甲弹丸（含曳光尾迹）
 * - hit-spark.webp：命中火花
 * - smoke.webp：烟团
 * - explosion-0…7.webp：坦克爆炸 8 帧序列
 * - loading-atlas.json：尺寸 / 锚点 / 炮口位置 / 时间线
 * - loading-sheet.webp：美术总览图（开发资料）
 */

import { CHASSIS_MODELS, type ChassisId } from '../chassis/chassisModel';
import { paintChassis, paintTurretPlatform } from '../chassis/chassisTexture';
import { paintWeapon } from '../weapons/weaponTexture';
import type { WeaponKind } from '../weapons/types';

export interface LoadingTankMeta {
  width: number;
  height: number;
  /** 炮口相对贴图的归一化坐标（0–1） */
  muzzle: { x: number; y: number };
}

export interface LoadingArtMeta {
  tanks: {
    player: LoadingTankMeta;
    enemy: LoadingTankMeta;
    playerWreck: LoadingTankMeta;
    enemyWreck: LoadingTankMeta;
  };
  shell: { width: number; height: number };
  muzzleFlash: { width: number; height: number };
  hitSpark: { width: number; height: number };
  smoke: { width: number; height: number };
  explosion: { frameWidth: number; frameHeight: number; frames: number; fps: number };
  palette: Record<string, string>;
}

export interface LoadingArtPack {
  canvases: Record<string, HTMLCanvasElement>;
  meta: LoadingArtMeta;
}

const TANK_WIDTH = 360;
const TANK_HEIGHT = 260;
const TANK_SCALE = 1.32;
const EXPLOSION_SIZE = 256;
const EXPLOSION_FRAMES = 8;

/** 简易可复现伪随机（保证每次烘焙的碎片与焦痕位置一致） */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D Canvas 上下文');
  return ctx;
}

/** 旋转模型局部坐标（母版像素）到目标画布坐标 */
function rotateLocal(x: number, y: number, scale: number, rotation: number): { x: number; y: number } {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return { x: (x * cos - y * sin) * scale, y: (x * sin + y * cos) * scale };
}

interface TankArtOptions {
  chassisId: ChassisId;
  weapon: WeaponKind;
  side: 'player' | 'enemy';
  wreck?: boolean;
}

/**
 * 绘制一台完整的俯视坦克：
 * 地面投影 → 阵营识别环 → 底盘 → 转动平台 → 主炮 → 识别标记 / 编号。
 * 车头朝右（玩家）或朝左（敌方），与加载界面的对峙构图一致。
 */
function paintLoadingTank(options: TankArtOptions): HTMLCanvasElement {
  const canvas = createCanvas(TANK_WIDTH, TANK_HEIGHT);
  const ctx = context2d(canvas);
  const cx = TANK_WIDTH * 0.5;
  const cy = TANK_HEIGHT * 0.52;
  const rotation = options.side === 'player' ? 0 : Math.PI;
  const accent = options.side === 'player' ? '#38BDF8' : '#FB7185';
  const accentSoft = options.side === 'player' ? 'rgba(56, 189, 248, 0.42)' : 'rgba(251, 113, 133, 0.42)';
  const model = CHASSIS_MODELS[options.chassisId];

  // 地面投影
  ctx.save();
  ctx.translate(cx, cy + 46);
  ctx.scale(1, 0.34);
  const shadow = ctx.createRadialGradient(0, 0, 8, 0, 0, 128);
  shadow.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
  shadow.addColorStop(0.62, 'rgba(0, 0, 0, 0.24)');
  shadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 阵营识别环（战术沙盘光圈）
  ctx.save();
  ctx.translate(cx, cy + 36);
  ctx.scale(1, 0.36);
  ctx.strokeStyle = accentSoft;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.arc(0, 0, 104, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 底部阵营光晕
  const glow = ctx.createRadialGradient(cx, cy, 10, cx, cy, 150);
  glow.addColorStop(0, options.side === 'player' ? 'rgba(56, 189, 248, 0.18)' : 'rgba(251, 113, 133, 0.16)');
  glow.addColorStop(1, 'rgba(7, 12, 23, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, TANK_WIDTH, TANK_HEIGHT);

  // 底盘（车体层与转动平台分开画，保持与游戏内一致的图层关系）
  paintChassis(ctx, options.chassisId, {
    centerX: cx,
    centerY: cy,
    scale: TANK_SCALE,
    rotation,
    includePlatform: false,
    armorLevel: options.wreck ? 2 : 0,
  });
  paintTurretPlatform(ctx, options.chassisId, {
    centerX: cx,
    centerY: cy,
    scale: TANK_SCALE,
    rotation,
    platformRotation: 0,
  });

  // 主炮：接口位置按车体旋转换算，炮口与车头同向
  const iface = model.interfaces[0];
  const pivot = rotateLocal(iface.x, iface.y, TANK_SCALE, rotation);
  paintWeapon(ctx, options.weapon, {
    centerX: cx + pivot.x,
    centerY: cy + pivot.y,
    scale: TANK_SCALE,
    rotation,
    recoil: 0,
  });

  // 战术编号（水平绘制，不随车体旋转）
  ctx.save();
  ctx.font = '700 12px "Cascadia Code", "JetBrains Mono", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.95;
  ctx.fillText(options.side === 'player' ? 'P-07' : 'E-13', cx, TANK_HEIGHT - 16);
  ctx.globalAlpha = 0.5;
  ctx.font = '600 8px "Cascadia Code", "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#8fa0ba';
  ctx.fillText(options.side === 'player' ? 'MEDIUM // BLUE' : 'HEAVY // RED', cx, TANK_HEIGHT - 4);
  ctx.restore();

  if (options.wreck) paintWreckOverlay(ctx, cx, cy);

  return canvas;
}

/** 残骸处理：整体压暗、焦黑斑、断炮管与余烬 */
function paintWreckOverlay(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
  ctx.save();
  // 只覆盖坦克自身像素，不污染透明背景
  ctx.globalCompositeOperation = 'source-atop';
  const char = ctx.createLinearGradient(0, cy - 90, 0, cy + 90);
  char.addColorStop(0, 'rgba(12, 16, 22, 0.34)');
  char.addColorStop(0.55, 'rgba(8, 11, 16, 0.66)');
  char.addColorStop(1, 'rgba(4, 6, 9, 0.82)');
  ctx.fillStyle = char;
  ctx.fillRect(0, 0, TANK_WIDTH, TANK_HEIGHT);

  const rand = mulberry32(0x7a3f);
  for (let i = 0; i < 26; i += 1) {
    const x = cx + (rand() - 0.5) * 220;
    const y = cy + (rand() - 0.5) * 130;
    const r = 6 + rand() * 26;
    const soot = ctx.createRadialGradient(x, y, 0, x, y, r);
    soot.addColorStop(0, 'rgba(2, 3, 5, 0.7)');
    soot.addColorStop(1, 'rgba(2, 3, 5, 0)');
    ctx.fillStyle = soot;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 断裂炮管（向车头方向断开的一截）
  ctx.strokeStyle = 'rgba(3, 5, 8, 0.9)';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx + 52, cy - 2);
  ctx.lineTo(cx + 96, cy + 16);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(249, 115, 22, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx + 66, cy + 4);
  ctx.lineTo(cx + 92, cy + 18);
  ctx.stroke();

  // 余烬
  const ember = mulberry32(0x2b91);
  for (let i = 0; i < 18; i += 1) {
    const x = cx + (ember() - 0.5) * 210;
    const y = cy + (ember() - 0.5) * 120;
    ctx.fillStyle = ember() > 0.5 ? 'rgba(251, 146, 60, 0.8)' : 'rgba(251, 191, 36, 0.7)';
    ctx.beginPath();
    ctx.arc(x, y, 0.8 + ember() * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 炮口火光：中心白热 + 多向尖刺 + 火星 */
function paintMuzzleFlash(): HTMLCanvasElement {
  const size = 160;
  const canvas = createCanvas(size, size);
  const ctx = context2d(canvas);
  const cx = size / 2;
  const cy = size / 2;

  const halo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 78);
  halo.addColorStop(0, 'rgba(255, 255, 255, 1)');
  halo.addColorStop(0.16, 'rgba(255, 244, 214, 0.98)');
  halo.addColorStop(0.42, 'rgba(251, 191, 36, 0.9)');
  halo.addColorStop(0.7, 'rgba(249, 115, 22, 0.42)');
  halo.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 78, 0, Math.PI * 2);
  ctx.fill();

  const rand = mulberry32(0x51aa);
  for (let i = 0; i < 11; i += 1) {
    const angle = (i / 11) * Math.PI * 2 + rand() * 0.22;
    const length = 42 + rand() * 34;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const spike = ctx.createLinearGradient(0, 0, length, 0);
    spike.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    spike.addColorStop(0.45, 'rgba(254, 215, 170, 0.8)');
    spike.addColorStop(1, 'rgba(249, 115, 22, 0)');
    ctx.fillStyle = spike;
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  for (let i = 0; i < 18; i += 1) {
    const angle = rand() * Math.PI * 2;
    const dist = 24 + rand() * 52;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255, 237, 213, 0.9)' : 'rgba(251, 146, 60, 0.85)';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, 0.8 + rand() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

/** 穿甲弹丸：朝 +X 的亮头 + 曳光尾迹 */
function paintShell(): HTMLCanvasElement {
  const width = 96;
  const height = 24;
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);
  const cy = height / 2;

  const trail = ctx.createLinearGradient(6, 0, 78, 0);
  trail.addColorStop(0, 'rgba(56, 189, 248, 0)');
  trail.addColorStop(0.5, 'rgba(125, 211, 252, 0.22)');
  trail.addColorStop(0.86, 'rgba(224, 242, 254, 0.85)');
  trail.addColorStop(1, 'rgba(255, 255, 255, 1)');
  ctx.fillStyle = trail;
  ctx.beginPath();
  ctx.moveTo(6, cy - 1.4);
  ctx.lineTo(76, cy - 4.2);
  ctx.lineTo(90, cy);
  ctx.lineTo(76, cy + 4.2);
  ctx.lineTo(6, cy + 1.4);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.beginPath();
  ctx.arc(82, cy, 5.4, 0, Math.PI * 2);
  ctx.fill();
  const glow = ctx.createRadialGradient(82, cy, 1, 82, cy, 18);
  glow.addColorStop(0, 'rgba(255, 221, 145, 0.9)');
  glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(82, cy, 18, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

/** 命中火花：白热核心 + 放射线 + 冲击环 */
function paintHitSpark(): HTMLCanvasElement {
  const size = 160;
  const canvas = createCanvas(size, size);
  const ctx = context2d(canvas);
  const cx = size / 2;
  const cy = size / 2;

  const core = ctx.createRadialGradient(cx, cy, 1, cx, cy, 46);
  core.addColorStop(0, 'rgba(255, 255, 255, 1)');
  core.addColorStop(0.24, 'rgba(255, 244, 214, 0.95)');
  core.addColorStop(0.6, 'rgba(251, 191, 36, 0.55)');
  core.addColorStop(1, 'rgba(249, 115, 22, 0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.fill();

  const rand = mulberry32(0x91c3);
  for (let i = 0; i < 14; i += 1) {
    const angle = rand() * Math.PI * 2;
    const inner = 12 + rand() * 8;
    const outer = 48 + rand() * 20;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(255, 237, 213, 0.9)' : 'rgba(251, 146, 60, 0.85)';
    ctx.lineWidth = 1.2 + rand() * 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(125, 211, 252, 0.5)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.stroke();
  return canvas;
}

/** 烟团：半透明灰烟 + 内部暖色余烬 */
function paintSmoke(): HTMLCanvasElement {
  const size = 128;
  const canvas = createCanvas(size, size);
  const ctx = context2d(canvas);
  const rand = mulberry32(0x6d11);
  for (let i = 0; i < 9; i += 1) {
    const x = 34 + rand() * 60;
    const y = 34 + rand() * 60;
    const r = 16 + rand() * 26;
    const puff = ctx.createRadialGradient(x, y, 0, x, y, r);
    puff.addColorStop(0, `rgba(148, 163, 184, ${0.16 + rand() * 0.12})`);
    puff.addColorStop(0.7, `rgba(100, 116, 139, ${0.1 + rand() * 0.1})`);
    puff.addColorStop(1, 'rgba(71, 85, 105, 0)');
    ctx.fillStyle = puff;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const ember = ctx.createRadialGradient(64, 68, 2, 64, 68, 26);
  ember.addColorStop(0, 'rgba(251, 146, 60, 0.34)');
  ember.addColorStop(1, 'rgba(251, 146, 60, 0)');
  ctx.fillStyle = ember;
  ctx.beginPath();
  ctx.arc(64, 68, 26, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}

/** 坦克爆炸序列帧：白闪 → 火球 → 碎片 → 烟尘 */
function paintExplosionFrame(index: number, frames: number): HTMLCanvasElement {
  const canvas = createCanvas(EXPLOSION_SIZE, EXPLOSION_SIZE);
  const ctx = context2d(canvas);
  const cx = EXPLOSION_SIZE / 2;
  const cy = EXPLOSION_SIZE / 2;
  const t = frames <= 1 ? 1 : index / (frames - 1);
  const rand = mulberry32(0x4e21 + index * 977);

  // 冲击波扩散环
  if (t < 0.55) {
    const waveR = 26 + t * 220;
    ctx.strokeStyle = `rgba(255, 237, 213, ${0.55 * (1 - t / 0.55)})`;
    ctx.lineWidth = 3.2 - t * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 火球（0–0.58）
  if (t < 0.58) {
    const k = Math.min(1, t / 0.3);
    const fireR = 22 + k * 88;
    const fire = ctx.createRadialGradient(cx, cy, 2, cx, cy, fireR);
    fire.addColorStop(0, `rgba(255, 255, 255, ${0.98 - t * 0.35})`);
    fire.addColorStop(0.26, `rgba(255, 240, 190, ${0.96 - t * 0.3})`);
    fire.addColorStop(0.58, `rgba(251, 146, 60, ${0.82 - t * 0.28})`);
    fire.addColorStop(0.86, `rgba(194, 65, 12, ${0.5 - t * 0.2})`);
    fire.addColorStop(1, 'rgba(120, 53, 15, 0)');
    ctx.fillStyle = fire;
    ctx.beginPath();
    ctx.arc(cx, cy, fireR, 0, Math.PI * 2);
    ctx.fill();

    // 不规则火舌
    for (let i = 0; i < 9; i += 1) {
      const angle = rand() * Math.PI * 2;
      const dist = fireR * (0.16 + rand() * 0.48);
      const r = 12 + rand() * 30 * k;
      const tongue = ctx.createRadialGradient(
        cx + Math.cos(angle) * dist,
        cy + Math.sin(angle) * dist,
        0,
        cx + Math.cos(angle) * dist,
        cy + Math.sin(angle) * dist,
        r,
      );
      tongue.addColorStop(0, `rgba(255, 214, 140, ${0.55 - t * 0.28})`);
      tongue.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = tongue;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 碎片（0.08–0.75）
  if (t > 0.08 && t < 0.78) {
    const frag = mulberry32(0x2f7d);
    for (let i = 0; i < 22; i += 1) {
      const angle = frag() * Math.PI * 2;
      const speed = 60 + frag() * 150;
      const dist = 18 + speed * t;
      const px = cx + Math.cos(angle) * dist;
      const py = cy + Math.sin(angle) * dist + t * t * 42;
      const size = 1 + frag() * 3.4;
      const fade = Math.max(0, 1 - t * 0.7);
      ctx.fillStyle = frag() > 0.55 ? `rgba(253, 186, 116, ${0.85 * fade})` : `rgba(120, 113, 108, ${0.75 * fade})`;
      ctx.beginPath();
      ctx.arc(px, py, Math.max(0.4, size * (1 - t * 0.45)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 烟尘（0.35–1）：多团不规则上升烟，而非单个大圆盘
  if (t > 0.35) {
    const smokeT = (t - 0.35) / 0.65;
    const puffs = mulberry32(0x9a41 + index * 131);
    for (let i = 0; i < 13; i += 1) {
      const angle = puffs() * Math.PI * 2;
      const baseDist = 12 + puffs() * 54;
      const dist = baseDist * (0.5 + smokeT * 0.8);
      const x = cx + Math.cos(angle) * dist;
      const y = cy - smokeT * (18 + puffs() * 52) + Math.sin(angle) * dist * 0.42;
      const r = 14 + puffs() * 18 + smokeT * (20 + puffs() * 26);
      const alpha = (0.09 + puffs() * 0.1) * Math.min(1, smokeT * 1.4);
      const puff = ctx.createRadialGradient(x, y, 0, x, y, r);
      puff.addColorStop(0, `rgba(82, 82, 91, ${alpha})`);
      puff.addColorStop(0.65, `rgba(63, 63, 70, ${alpha * 0.7})`);
      puff.addColorStop(1, 'rgba(39, 39, 42, 0)');
      ctx.fillStyle = puff;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // 零星余烬
    const embers = mulberry32(0x5c33 + index * 71);
    for (let i = 0; i < 10; i += 1) {
      const angle = embers() * Math.PI * 2;
      const dist = 20 + embers() * 98;
      const x = cx + Math.cos(angle) * dist;
      const y = cy + Math.sin(angle) * dist * 0.6 - smokeT * 26;
      ctx.fillStyle = `rgba(251, 146, 60, ${0.55 * (1 - smokeT)})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.9 + embers() * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return canvas;
}

/** 美术总览图（开发资料，不参与运行时） */
function paintLoadingSheet(pack: LoadingArtPack): HTMLCanvasElement {
  const width = 1600;
  const height = 900;
  const canvas = createCanvas(width, height);
  const ctx = context2d(canvas);

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#081120');
  bg.addColorStop(1, '#050a12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = 'rgba(125, 160, 200, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#e8effa';
  ctx.font = '700 32px "Bahnschrift", "Microsoft YaHei", sans-serif';
  ctx.fillText('加载界面战斗美术', 64, 92);
  ctx.fillStyle = '#5c718e';
  ctx.font = '600 13px "Cascadia Code", Consolas, monospace';
  ctx.fillText('LOADING BATTLE ART / TANK ARENA', 64, 118);

  ctx.fillStyle = '#8fa0ba';
  ctx.font = '600 12px "Cascadia Code", Consolas, monospace';
  ctx.fillText('TANKS · PLAYER / ENEMY', 64, 168);
  const player = pack.canvases.tankPlayer;
  const enemy = pack.canvases.tankEnemy;
  const wreckP = pack.canvases.tankPlayerWreck;
  const wreckE = pack.canvases.tankEnemyWreck;
  ctx.drawImage(player, 64, 190, player.width * 0.95, player.height * 0.95);
  ctx.drawImage(enemy, 400, 190, enemy.width * 0.95, enemy.height * 0.95);
  ctx.drawImage(wreckP, 64, 430, wreckP.width * 0.78, wreckP.height * 0.78);
  ctx.drawImage(wreckE, 400, 430, wreckE.width * 0.78, wreckE.height * 0.78);

  ctx.fillStyle = '#8fa0ba';
  ctx.font = '600 12px "Cascadia Code", Consolas, monospace';
  ctx.fillText('FX · SHELL / MUZZLE / HIT / SMOKE', 800, 168);
  ctx.drawImage(pack.canvases.shell, 800, 190, 192, 48);
  ctx.drawImage(pack.canvases.muzzleFlash, 800, 260, 160, 160);
  ctx.drawImage(pack.canvases.hitSpark, 980, 260, 160, 160);
  ctx.drawImage(pack.canvases.smoke, 1160, 260, 128, 128);

  ctx.fillStyle = '#8fa0ba';
  ctx.font = '600 12px "Cascadia Code", Consolas, monospace';
  ctx.fillText('EXPLOSION FRAMES · 8 × 256', 800, 452);
  for (let i = 0; i < EXPLOSION_FRAMES; i += 1) {
    const frame = pack.canvases[`explosion${i}`];
    const col = i % 4;
    const row = Math.floor(i / 4);
    ctx.drawImage(frame, 800 + col * 165, 470 + row * 165, 150, 150);
    ctx.fillStyle = 'rgba(143, 160, 186, 0.65)';
    ctx.font = '600 10px "Cascadia Code", Consolas, monospace';
    ctx.fillText(`F${i}`, 800 + col * 165, 630 + row * 165);
  }

  ctx.fillStyle = '#8fa0ba';
  ctx.font = '600 12px "Cascadia Code", Consolas, monospace';
  ctx.fillText('PALETTE', 64, 700);
  const palette = Object.entries(pack.meta.palette);
  palette.forEach(([name, color], i) => {
    const x = 64 + i * 150;
    ctx.fillStyle = color;
    ctx.fillRect(x, 720, 116, 34);
    ctx.fillStyle = 'rgba(232, 239, 250, 0.72)';
    ctx.font = '600 9px "Cascadia Code", Consolas, monospace';
    ctx.fillText(name.toUpperCase(), x, 770);
  });

  ctx.fillStyle = 'rgba(92, 113, 142, 0.8)';
  ctx.font = '500 10px "Cascadia Code", Consolas, monospace';
  ctx.fillText('BUILD 2026.12 · GENERATED BY scripts/bake-loading-art.mjs', 64, 858);
  return canvas;
}

/**
 * 生成全部加载界面战斗贴图。
 * 由烘焙脚本在浏览器内调用；返回 canvas 集合与元数据。
 */
export function renderLoadingArtPack(): LoadingArtPack {
  const player = paintLoadingTank({
    chassisId: 'medium-tank',
    weapon: 'standard-cannon',
    side: 'player',
  });
  const enemy = paintLoadingTank({
    chassisId: 'heavy-tank',
    weapon: 'heavy-cannon',
    side: 'enemy',
  });
  const playerWreck = paintLoadingTank({
    chassisId: 'medium-tank',
    weapon: 'standard-cannon',
    side: 'player',
    wreck: true,
  });
  const enemyWreck = paintLoadingTank({
    chassisId: 'heavy-tank',
    weapon: 'heavy-cannon',
    side: 'enemy',
    wreck: true,
  });

  const canvases: Record<string, HTMLCanvasElement> = {
    tankPlayer: player,
    tankEnemy: enemy,
    tankPlayerWreck: playerWreck,
    tankEnemyWreck: enemyWreck,
    muzzleFlash: paintMuzzleFlash(),
    shell: paintShell(),
    hitSpark: paintHitSpark(),
    smoke: paintSmoke(),
  };
  for (let i = 0; i < EXPLOSION_FRAMES; i += 1) {
    canvases[`explosion${i}`] = paintExplosionFrame(i, EXPLOSION_FRAMES);
  }

  const meta: LoadingArtMeta = {
    tanks: {
      // 炮口位置来自主炮接口 + 炮管延伸的实测比例；运行时按贴图宽度换算
      player: { width: TANK_WIDTH, height: TANK_HEIGHT, muzzle: { x: 0.84, y: 0.5 } },
      enemy: { width: TANK_WIDTH, height: TANK_HEIGHT, muzzle: { x: 0.16, y: 0.5 } },
      playerWreck: { width: TANK_WIDTH, height: TANK_HEIGHT, muzzle: { x: 0.84, y: 0.5 } },
      enemyWreck: { width: TANK_WIDTH, height: TANK_HEIGHT, muzzle: { x: 0.16, y: 0.5 } },
    },
    shell: { width: 96, height: 24 },
    muzzleFlash: { width: 160, height: 160 },
    hitSpark: { width: 160, height: 160 },
    smoke: { width: 128, height: 128 },
    explosion: { frameWidth: EXPLOSION_SIZE, frameHeight: EXPLOSION_SIZE, frames: EXPLOSION_FRAMES, fps: 16 },
    palette: {
      player: '#38BDF8',
      enemy: '#FB7185',
      armor: '#94A3B8',
      fire: '#FB923C',
      ember: '#FBBF24',
      background: '#050A12',
    },
  };

  const pack: LoadingArtPack = { canvases, meta };
  canvases.sheet = paintLoadingSheet(pack);
  return pack;
}