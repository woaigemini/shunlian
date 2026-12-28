/**
 * 加载界面 · 坦克互相开炮实时演出
 *
 * 创意：
 * - 加载进度条就是「敌方装甲条」：加载 0% = 满血，加载 100% = 装甲被打到 0；
 * - 双方坦克在加载期间持续对射，敌方装甲每掉一格触发一次命中火花；
 * - 加载完成时由玩家坦克打出最后一发处决弹，敌方坦克爆炸并留下残骸，
 *   随后加载界面淡出 —— 用一场小型战斗代替传统的转圈/进度条。
 *
 * 实现说明：
 * - 所有视觉素材来自 public/assets/loading/ 下由 scripts/bake-loading-art.mjs 烘焙的 WebP；
 * - 音效由 loadingAudio.ts 实时合成（未解锁 AudioContext 时自动静默）；
 * - 本模块不依赖游戏内底盘 / 武器 / 音频模块，加载界面保持轻量；
 * - 贴图加载失败时使用程序化占位绘制，不影响加载流程。
 */

import { LoadingAudio } from './loadingAudio';

export interface LoadingBattleOptions {
  canvas: HTMLCanvasElement;
  /** 敌方血条轨道（命中时抖动 / 闪光） */
  hpTrack: HTMLElement | null;
  /** 战斗画面容器（贴图就绪后切到实时动画） */
  arena: HTMLElement | null;
  /** 加载界面统一的音效播放器（未解锁时静默） */
  audio?: LoadingAudio | null;
}

interface ShellFx {
  x: number;
  y: number;
  tx: number;
  ty: number;
  angle: number;
  age: number;
  life: number;
  fromPlayer: boolean;
}

interface MuzzleFx {
  x: number;
  y: number;
  angle: number;
  age: number;
  life: number;
}

interface HitFx {
  x: number;
  y: number;
  age: number;
  life: number;
  fromPlayer: boolean;
}

interface ParticleFx {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  kind: 'smoke' | 'spark';
  tint: string;
}

interface TankLayout {
  tankW: number;
  tankH: number;
  playerX: number;
  enemyX: number;
  baseY: number;
  playerMuzzleX: number;
  enemyMuzzleX: number;
  muzzleY: number;
}

const ASSET_BASE = './assets/loading/';
const ASSET_URLS: Record<string, string> = {
  tankPlayer: `${ASSET_BASE}tank-player.webp`,
  tankEnemy: `${ASSET_BASE}tank-enemy.webp`,
  tankPlayerWreck: `${ASSET_BASE}tank-player-wreck.webp`,
  tankEnemyWreck: `${ASSET_BASE}tank-enemy-wreck.webp`,
  muzzleFlash: `${ASSET_BASE}muzzle-flash.webp`,
  shell: `${ASSET_BASE}shell.webp`,
  hitSpark: `${ASSET_BASE}hit-spark.webp`,
  smoke: `${ASSET_BASE}smoke.webp`,
};
for (let i = 0; i < 8; i += 1) ASSET_URLS[`explosion${i}`] = `${ASSET_BASE}explosion-${i}.webp`;

const HP_SEGMENTS = 12;
const EXPLOSION_FRAME_TIME = 0.07;

export class LoadingBattle {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly hpTrack: HTMLElement | null;
  private readonly arena: HTMLElement | null;
  private readonly audio: LoadingAudio | null;
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly reducedMotion: boolean;

  private resizeObserver: ResizeObserver | null = null;
  private rafId = 0;
  private lastTime = 0;
  private time = 0;
  private active = true;

  private viewW = 700;
  private viewH = 156;
  private dpr = 1;

  /** 敌装甲 0–1（1 = 满血） */
  private health = 1;
  private targetHealth = 1;
  private playerFireTimer = 0.55;
  private enemyFireTimer = 1.25;
  private playerRecoil = 0;
  private enemyRecoil = 0;
  private enemyHitFlash = 0;
  private playerHitFlash = 0;
  private shake = 0;
  private screenFlash = 0;
  private explosionAge = -1;
  private enemyWreckVisible = false;
  private ready = false;
  private victoryPending = false;
  private victoryDone = false;
  private victoryResolve: (() => void) | null = null;
  private victoryPromise: Promise<void> | null = null;
  /** 击毁后的战术确认音定时器 */
  private victoryCueTimer = 0;

  private shells: ShellFx[] = [];
  private muzzles: MuzzleFx[] = [];
  private hits: HitFx[] = [];
  private particles: ParticleFx[] = [];

  constructor(options: LoadingBattleOptions) {
    this.canvas = options.canvas;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建加载界面战斗画布');
    this.ctx = ctx;
    this.hpTrack = options.hpTrack;
    this.arena = options.arena;
    this.audio = options.audio ?? null;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    void this.loadAssets();
  }

  static attach(root: ParentNode, audio?: LoadingAudio | null): LoadingBattle | null {
    const canvas = root.querySelector<HTMLCanvasElement>('#boot-battle-canvas');
    if (!canvas) return null;
    return new LoadingBattle({
      canvas,
      hpTrack: root.querySelector<HTMLElement>('#boot-hp-track'),
      arena: root.querySelector<HTMLElement>('#boot-arena'),
      audio: audio ?? null,
    });
  }

  /** 由加载进度驱动：剩余装甲比例（1 → 0） */
  setHealthRatio(ratio: number): void {
    this.targetHealth = Math.max(0, Math.min(1, ratio));
  }

  /** 重新开始一场加载战斗（车库确认后二次加载时复用） */
  reset(): void {
    if (this.victoryResolve) {
      const resolve = this.victoryResolve;
      this.victoryResolve = null;
      resolve();
    }
    this.victoryPromise = null;
    this.clearVictoryCue();
    this.health = 1;
    this.targetHealth = 1;
    this.enemyWreckVisible = false;
    this.explosionAge = -1;
    this.victoryPending = false;
    this.victoryDone = false;
    this.victoryFallback = 1.6;
    this.shells = [];
    this.muzzles = [];
    this.hits = [];
    this.particles = [];
    this.enemyHitFlash = 0;
    this.playerHitFlash = 0;
    this.shake = 0;
    this.screenFlash = 0;
    this.playerFireTimer = 0.55;
    this.enemyFireTimer = 1.25;
  }

  /** 加载层隐藏后暂停绘制，避免后台空转；再次 show 时恢复 */
  pause(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  resume(): void {
    if (this.active) return;
    this.active = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  /**
   * 播放完成演出：处决弹 → 命中 → 敌方爆炸 → 残骸。
   * resolve 时视觉演出已经完成，加载界面可以开始淡出。
   */
  victory(): Promise<void> {
    if (this.victoryDone) return Promise.resolve();
    if (this.victoryPromise) return this.victoryPromise;
    this.victoryPending = true;
    this.targetHealth = 0;
    this.health = 0;
    this.victoryFallback = 1.6;
    this.fireShell(true);
    this.victoryPromise = new Promise<void>((resolve) => {
      this.victoryResolve = resolve;
    });
    return this.victoryPromise;
  }

  /** 加载失败 / 销毁时停止动画 */
  halt(): void {
    this.active = false;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.clearVictoryCue();
    if (this.victoryResolve) {
      const resolve = this.victoryResolve;
      this.victoryResolve = null;
      resolve();
    }
    this.victoryPromise = null;
  }

  /* ───────────────────────── 资源加载 ───────────────────────── */

  private async loadAssets(): Promise<void> {
    const entries = Object.entries(ASSET_URLS);
    await Promise.all(
      entries.map(
        ([key, url]) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            // 加载页贴图属于装饰性资源：降低网络优先级，避免与主脚本 / 首帧关键资源抢带宽。
            img.setAttribute('fetchpriority', 'low');
            img.onload = () => {
              this.images.set(key, img);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = url;
          }),
      ),
    );
    this.ready = true;
    // 贴图（含 HTML 静态图缓存）就绪后，从静态构图切换到实时战斗动画；
    // 若全部贴图加载失败则保留 HTML 静态坦克，避免切换到空白画面。
    if (this.images.size > 0) this.arena?.classList.add('is-live');
  }

  /* ───────────────────────── 尺寸与布局 ───────────────────────── */

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.viewW = width;
    this.viewH = height;
    this.dpr = dpr;
    if (this.canvas.width !== Math.round(width * dpr) || this.canvas.height !== Math.round(height * dpr)) {
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
    }
  }

  private layout(): TankLayout {
    const tankW = Math.min(210, Math.max(126, this.viewW * 0.28));
    const tankH = tankW * (260 / 360);
    const playerX = tankW * 0.5 + 10;
    const enemyX = this.viewW - tankW * 0.5 - 10;
    const baseY = this.viewH * 0.56;
    return {
      tankW,
      tankH,
      playerX,
      enemyX,
      baseY,
      // 贴图炮口位于 84% / 16% 宽度处（见 loading-atlas.json）
      playerMuzzleX: playerX + (0.84 - 0.5) * tankW,
      enemyMuzzleX: enemyX + (0.16 - 0.5) * tankW,
      muzzleY: baseY + (0.5 - 0.5) * tankH,
    };
  }

  /* ───────────────────────── 主循环 ───────────────────────── */

  private readonly tick = (now: number): void => {
    if (!this.active) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;
    this.update(dt);
    this.draw();
    this.rafId = requestAnimationFrame(this.tick);
  };

  private update(dt: number): void {
    // 血条平滑：加载进度停下时战斗仍在持续，只是装甲不再掉血
    const before = this.health;
    this.health += (this.targetHealth - this.health) * Math.min(1, dt * 7);
    if (Math.abs(this.targetHealth - this.health) < 0.001) this.health = this.targetHealth;
    const beforeSegment = Math.ceil(before * HP_SEGMENTS);
    const nowSegment = Math.ceil(this.health * HP_SEGMENTS);
    if (nowSegment < beforeSegment && !this.victoryPending) {
      // 跨装甲格：在敌方车体上补一次命中反馈（普通开火仍由下方计时器维持）
      this.enemyHitFlash = Math.max(this.enemyHitFlash, 0.85);
      this.shake = Math.max(this.shake, 0.45);
      this.flashHpTrack();
      const layout = this.layout();
      this.hits.push({
        x: layout.enemyX + (Math.random() - 0.5) * 18,
        y: layout.baseY + (Math.random() - 0.5) * 8,
        age: 0,
        life: this.reducedMotion ? 0.12 : 0.22,
        fromPlayer: true,
      });
      this.spawnImpactParticles(layout.enemyX, layout.baseY, true);
    }

    if (!this.victoryPending && this.explosionAge < 0) {
      this.playerFireTimer -= dt;
      if (this.playerFireTimer <= 0) {
        this.fireShell(true);
        this.playerFireTimer = 1.25 + Math.random() * 0.55;
      }
      this.enemyFireTimer -= dt;
      if (this.enemyFireTimer <= 0) {
        this.fireShell(false);
        this.enemyFireTimer = 1.8 + Math.random() * 0.7;
      }
    }

    // 炮弹飞行与命中
    for (const shell of this.shells) {
      shell.age += dt;
      if (shell.age >= shell.life) {
        this.onShellImpact(shell);
        shell.age = shell.life;
      }
    }
    this.shells = this.shells.filter((shell) => shell.age < shell.life);

    // 炮口 / 命中特效
    for (const fx of this.muzzles) fx.age += dt;
    for (const fx of this.hits) fx.age += dt;
    this.muzzles = this.muzzles.filter((fx) => fx.age < fx.life);
    this.hits = this.hits.filter((fx) => fx.age < fx.life);

    // 粒子
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += (p.kind === 'smoke' ? -8 : 74) * dt;
      p.vx *= 1 - dt * 0.9;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);

    // 衰减
    this.playerRecoil = Math.max(0, this.playerRecoil - dt * 8);
    this.enemyRecoil = Math.max(0, this.enemyRecoil - dt * 8);
    this.enemyHitFlash = Math.max(0, this.enemyHitFlash - dt * 7);
    this.playerHitFlash = Math.max(0, this.playerHitFlash - dt * 7);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.screenFlash = Math.max(0, this.screenFlash - dt * 8);

    // 爆炸序列与残骸
    if (this.explosionAge >= 0) {
      this.explosionAge += dt;
      if (this.explosionAge >= EXPLOSION_FRAME_TIME * 8 + 0.18) {
        this.explosionAge = -1;
        this.enemyWreckVisible = true;
        if (this.victoryResolve) {
          const resolve = this.victoryResolve;
          this.victoryResolve = null;
          this.victoryDone = true;
          resolve();
        }
      }
    }

    // 胜利兜底：若贴图加载失败导致炮弹未命中，1.6s 后也强制完成
    if (this.victoryPending && !this.victoryDone && this.explosionAge < 0 && this.time > 0) {
      this.victoryFallback -= dt;
      if (this.victoryFallback <= 0) {
        this.startExplosion();
        this.victoryFallback = 1;
      }
    }
  }

  private victoryFallback = 1.6;

  private fireShell(fromPlayer: boolean): void {
    const layout = this.layout();
    const fromX = fromPlayer ? layout.playerMuzzleX : layout.enemyMuzzleX;
    const toX = fromPlayer ? layout.enemyX : layout.playerX;
    const angle = Math.atan2(layout.baseY - layout.muzzleY, toX - fromX);
    this.shells.push({
      x: fromX,
      y: layout.muzzleY,
      tx: toX,
      ty: layout.baseY,
      angle,
      age: 0,
      life: fromPlayer ? 0.2 : 0.3,
      fromPlayer,
    });
    this.muzzles.push({ x: fromX, y: layout.muzzleY, angle, age: 0, life: this.reducedMotion ? 0.05 : 0.09 });
    if (fromPlayer) this.playerRecoil = 1;
    else this.enemyRecoil = 1;
    this.spawnMuzzleParticles(fromX, layout.muzzleY, angle);
    this.audio?.play(fromPlayer ? 'cannon-light' : 'cannon-heavy', fromPlayer ? 0.9 : 0.82);
  }

  private onShellImpact(shell: ShellFx): void {
    this.hits.push({
      x: shell.tx,
      y: shell.ty + (Math.random() - 0.5) * 6,
      age: 0,
      life: this.reducedMotion ? 0.12 : 0.22,
      fromPlayer: shell.fromPlayer,
    });
    this.spawnImpactParticles(shell.tx, shell.ty, shell.fromPlayer);
    this.audio?.play(shell.fromPlayer ? 'armor-hit' : 'ricochet', shell.fromPlayer ? 0.85 : 0.65);
    if (shell.fromPlayer) {
      this.enemyHitFlash = 1;
      this.shake = Math.max(this.shake, 0.6);
      if (this.victoryPending && this.explosionAge < 0 && !this.enemyWreckVisible) {
        this.startExplosion();
      }
    } else {
      this.playerHitFlash = 0.8;
      this.shake = Math.max(this.shake, 0.35);
    }
  }

  private startExplosion(): void {
    this.explosionAge = 0;
    this.enemyHitFlash = 1;
    this.screenFlash = 0.55;
    this.shake = 1.2;
    this.audio?.play('explosion', 1);
    this.scheduleVictoryCue();
    const layout = this.layout();
    for (let i = 0; i < 18; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 150;
      this.particles.push({
        x: layout.enemyX,
        y: layout.baseY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        age: 0,
        life: 0.4 + Math.random() * 0.6,
        size: 0.6 + Math.random() * 2.4,
        kind: 'spark',
        tint: Math.random() > 0.45 ? '251, 146, 60' : '255, 237, 213',
      });
    }
    for (let i = 0; i < 8; i += 1) {
      this.particles.push({
        x: layout.enemyX + (Math.random() - 0.5) * 60,
        y: layout.baseY + (Math.random() - 0.5) * 30,
        vx: (Math.random() - 0.5) * 24,
        vy: -10 - Math.random() * 20,
        age: 0,
        life: 0.7 + Math.random() * 0.8,
        size: 0.7 + Math.random() * 0.9,
        kind: 'smoke',
        tint: '82, 82, 91',
      });
    }
  }

  private flashHpTrack(): void {
    if (!this.hpTrack) return;
    this.hpTrack.classList.remove('is-hit');
    // 强制重排以重启动画
    void this.hpTrack.offsetWidth;
    this.hpTrack.classList.add('is-hit');
  }

  /** 爆炸后延迟播放战术确认音，与爆炸尾音形成「击毁 → 加载完成」的收束 */
  private scheduleVictoryCue(): void {
    this.clearVictoryCue();
    this.victoryCueTimer = window.setTimeout(() => {
      this.victoryCueTimer = 0;
      this.audio?.play('victory', 0.72);
    }, 620);
  }

  private clearVictoryCue(): void {
    if (!this.victoryCueTimer) return;
    window.clearTimeout(this.victoryCueTimer);
    this.victoryCueTimer = 0;
  }

  private spawnMuzzleParticles(x: number, y: number, angle: number): void {
    if (this.reducedMotion) return;
    for (let i = 0; i < 5; i += 1) {
      const a = angle + (Math.random() - 0.5) * 0.9;
      const speed = 40 + Math.random() * 70;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        age: 0,
        life: 0.15 + Math.random() * 0.2,
        size: 0.5 + Math.random() * 1.4,
        kind: 'spark',
        tint: '255, 237, 213',
      });
    }
  }

  private spawnImpactParticles(x: number, y: number, fromPlayer: boolean): void {
    if (this.reducedMotion) return;
    const tint = fromPlayer ? '251, 146, 60' : '125, 211, 252';
    for (let i = 0; i < 8; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 90;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: 0.18 + Math.random() * 0.3,
        size: 0.5 + Math.random() * 1.8,
        kind: 'spark',
        tint,
      });
    }
    this.particles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 12,
      vy: -6,
      age: 0,
      life: 0.45,
      size: 0.6,
      kind: 'smoke',
      tint: '100, 116, 139',
    });
  }

  /* ───────────────────────── 绘制 ───────────────────────── */

  private draw(): void {
    const ctx = this.ctx;
    const w = this.viewW;
    const h = this.viewH;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.drawBackdrop(ctx, w, h);

    const layout = this.layout();
    const shakeX = this.shake > 0 ? Math.sin(this.time * 72) * 2.2 * this.shake : 0;
    const shakeY = this.shake > 0 ? Math.cos(this.time * 63) * 1.4 * this.shake : 0;
    ctx.save();
    ctx.translate(shakeX, shakeY);

    this.drawTank(ctx, layout, 'player');
    this.drawTank(ctx, layout, 'enemy');

    // 炮弹
    for (const shell of this.shells) {
      const t = shell.age / shell.life;
      const x = shell.x + (shell.tx - shell.x) * t;
      const y = shell.y + (shell.ty - shell.y) * t;
      const img = this.images.get('shell');
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(shell.angle);
      if (img) {
        const shellW = 68;
        ctx.drawImage(img, -shellW * 0.72, -9, shellW, shellW * 0.25);
      } else {
        ctx.fillStyle = '#fef3c7';
        ctx.fillRect(-20, -1.4, 26, 2.8);
      }
      ctx.restore();
    }

    // 炮口火光
    for (const fx of this.muzzles) {
      const img = this.images.get('muzzleFlash');
      const p = fx.age / fx.life;
      if (!img) continue;
      const size = 72 + p * 22;
      ctx.save();
      ctx.globalAlpha = 1 - p;
      ctx.translate(fx.x, fx.y);
      ctx.rotate(fx.angle);
      ctx.drawImage(img, -size * 0.42, -size / 2, size, size);
      ctx.restore();
    }

    // 命中火花
    for (const fx of this.hits) {
      const img = this.images.get('hitSpark');
      const p = fx.age / fx.life;
      if (!img) continue;
      const size = 54 + p * 34;
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.95;
      ctx.translate(fx.x, fx.y);
      ctx.drawImage(img, -size / 2, -size / 2, size, size);
      ctx.restore();
    }

    this.drawParticles(ctx);

    // 爆炸序列
    if (this.explosionAge >= 0) {
      const frame = Math.min(7, Math.floor(this.explosionAge / EXPLOSION_FRAME_TIME));
      const img = this.images.get(`explosion${frame}`);
      if (img) {
        const size = layout.tankW * 1.6;
        ctx.save();
        ctx.globalAlpha = Math.min(1, 0.9);
        ctx.drawImage(img, layout.enemyX - size / 2, layout.baseY - size / 2, size, size);
        ctx.restore();
      } else {
        const radius = 20 + Math.min(1, this.explosionAge / 0.4) * 70;
        const fire = ctx.createRadialGradient(layout.enemyX, layout.baseY, 2, layout.enemyX, layout.baseY, radius);
        fire.addColorStop(0, 'rgba(255,255,255,.95)');
        fire.addColorStop(0.4, 'rgba(251,146,60,.9)');
        fire.addColorStop(1, 'rgba(120,53,15,0)');
        ctx.fillStyle = fire;
        ctx.beginPath();
        ctx.arc(layout.enemyX, layout.baseY, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // 屏幕闪光与震动衰减（不随震屏移动）
    if (this.screenFlash > 0) {
      ctx.fillStyle = `rgba(255, 240, 214, ${this.screenFlash * 0.32})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  private drawBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // 地面暗部与两侧阵营氛围光
    const ground = ctx.createLinearGradient(0, h * 0.34, 0, h);
    ground.addColorStop(0, 'rgba(8, 16, 28, 0)');
    ground.addColorStop(1, 'rgba(8, 16, 28, 0.72)');
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, w, h);

    const leftGlow = ctx.createRadialGradient(w * 0.14, h * 0.58, 4, w * 0.14, h * 0.58, w * 0.32);
    leftGlow.addColorStop(0, 'rgba(56, 189, 248, 0.07)');
    leftGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = leftGlow;
    ctx.fillRect(0, 0, w * 0.5, h);

    const rightGlow = ctx.createRadialGradient(w * 0.86, h * 0.58, 4, w * 0.86, h * 0.58, w * 0.32);
    rightGlow.addColorStop(0, 'rgba(251, 113, 133, 0.07)');
    rightGlow.addColorStop(1, 'rgba(251, 113, 133, 0)');
    ctx.fillStyle = rightGlow;
    ctx.fillRect(w * 0.5, 0, w * 0.5, h);

    // 战术地面透视网格
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 160, 200, 0.1)';
    ctx.lineWidth = 1;
    const horizon = h * 0.7;
    for (let i = -3; i <= 3; i += 1) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + i * w * 0.11, horizon);
      ctx.lineTo(w / 2 + i * w * 0.42, h);
      ctx.stroke();
    }
    for (let j = 1; j <= 4; j += 1) {
      const y = horizon + (h - horizon) * (j / 4) ** 1.5;
      ctx.globalAlpha = 0.7 - j * 0.12;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    // 中央战术分割线
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 160, 200, 0.14)';
    ctx.setLineDash([3, 7]);
    ctx.beginPath();
    ctx.moveTo(w / 2, h * 0.18);
    ctx.lineTo(w / 2, h * 0.9);
    ctx.stroke();
    ctx.restore();
  }

  private drawTank(ctx: CanvasRenderingContext2D, layout: TankLayout, side: 'player' | 'enemy'): void {
    const isPlayer = side === 'player';
    const baseX = isPlayer ? layout.playerX : layout.enemyX;
    const baseY = layout.baseY;
    const recoil = isPlayer ? this.playerRecoil : this.enemyRecoil;
    // 后坐方向：玩家坦克向右开炮 → 向左退；敌方相反
    const recoilOffset = isPlayer ? -recoil * 3.4 : recoil * 3.4;
    const float = this.reducedMotion ? 0 : Math.sin(this.time * 1.7 + (isPlayer ? 0 : 1.4)) * 1.4;
    const flash = isPlayer ? this.playerHitFlash : this.enemyHitFlash;
    const shake = !isPlayer && flash > 0 ? Math.sin(this.time * 90) * flash * 2.6 : 0;

    let key = isPlayer ? 'tankPlayer' : 'tankEnemy';
    if (!isPlayer && (this.enemyWreckVisible || this.explosionAge >= 0)) key = 'tankEnemyWreck';
    const img = this.images.get(key);

    ctx.save();
    ctx.translate(baseX + recoilOffset + shake, baseY + float);
    if (img) {
      ctx.drawImage(img, -layout.tankW / 2, -layout.tankH / 2, layout.tankW, layout.tankH);
    } else {
      this.drawFallbackTank(ctx, layout.tankW, layout.tankH, isPlayer);
    }

    // 受击闪白 / 红色装甲过载光
    if (flash > 0) {
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, layout.tankW * 0.48);
      glow.addColorStop(0, `rgba(255, 255, 255, ${flash * 0.32})`);
      glow.addColorStop(0.5, `rgba(251, 146, 60, ${flash * 0.28})`);
      glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(0, 0, layout.tankW * 0.48, layout.tankH * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFallbackTank(ctx: CanvasRenderingContext2D, w: number, h: number, isPlayer: boolean): void {
    const color = isPlayer ? '#38bdf8' : '#fb7185';
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-w * 0.38, -h * 0.3, w * 0.76, h * 0.6, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(isPlayer ? w * 0.28 : -w * 0.42, -3, w * 0.18, 6);
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const t = p.age / p.life;
      if (p.kind === 'smoke') {
        const img = this.images.get('smoke');
        if (img) {
          const size = 22 + t * 34 * p.size;
          ctx.save();
          ctx.globalAlpha = (1 - t) * 0.42;
          ctx.drawImage(img, p.x - size / 2, p.y - size / 2, size, size);
          ctx.restore();
        }
      } else {
        ctx.fillStyle = `rgba(${p.tint}, ${1 - t})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.3, p.size * (1 - t * 0.5)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}