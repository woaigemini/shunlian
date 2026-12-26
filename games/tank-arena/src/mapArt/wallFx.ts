/**
 * 墙体受击 / 摧毁特效控制器（纯逻辑、零 DOM、零 Canvas 依赖）
 *
 * 与 weapons/fireFeedback 同一设计范式：外部只喂「事件 + dt」，控制器维护
 * 「瞬时粒子 / 闪光 / 冲击环 + 墙体弹痕 + 破口残骸贴花 + 逐墙受损档位」，
 * 每帧输出只读快照交给 wallFxPaint 绘制。
 *
 * 生命周期：
 * - 受击（registerHit）：生成材质专属碎屑 / 粉尘 / 火星 + 命中点弹痕；按 HP 比例返回受损档位（0/1/2），
 *   档位变化时调用方刷新该墙贴图（完好 → 受损 → 濒毁）；每面墙弹痕数量有上限（默认 6，超出挤掉最旧）；
 * - 摧毁（registerDestroyed）：清掉该墙全部弹痕、生成崩塌闪光 / 冲击环 / 大块残骸 / 烟尘 / 火星，
 *   并追加一条永久残骸贴花（rubble，破口位置标记，直到 reset 或超出上限）；
 * - update(dt)：推进粒子年龄、延迟烟尘展开、粒子/闪光/冲击环到期移除；弹痕与残骸贴花永久保留；
 * - reset()：清空全部状态并重置随机序列（换图 / 重开对局）。
 */

import type { MapWall } from '../mapModel';
import type { WeaponKind } from '../weapons/types';
import {
  WALL_HIT_WEAPON_POWER,
  hashWallSeed,
  spawnWallDestructionFx,
  spawnWallImpactFx,
  wallDamageLevel,
  wallFxGeometryOf,
  wallFxProfileOfWallType,
  wallFxRng,
  type WallFlash,
  type WallFxKey,
  type WallHitMark,
  type WallParticle,
  type WallRubbleRecord,
  type WallShock,
} from './wallFxModel';

/* ───────────────────────── 快照类型 ───────────────────────── */

export interface WallFxParticleView extends WallParticle {
  /** 0–1：年龄 / 寿命（延迟阶段为 0） */
  readonly progress: number;
}

export interface WallFxFlashView {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  readonly coreColor: string;
  readonly progress: number;
  readonly alpha: number;
}

export interface WallFxShockView {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  readonly progress: number;
  readonly alpha: number;
}

export interface WallHitMarkView extends WallHitMark {
  readonly alpha: number;
}

export interface WallFxSnapshot {
  readonly particles: readonly WallFxParticleView[];
  readonly flashes: readonly WallFxFlashView[];
  readonly shocks: readonly WallFxShockView[];
  readonly hitMarks: readonly WallHitMarkView[];
  readonly rubbles: readonly WallRubbleRecord[];
  /** 当前是否有任何动态特效（粒子 / 闪光 / 冲击环）在播放 */
  readonly active: boolean;
}

/* ───────────────────────── 输入 / 输出 ───────────────────────── */

export interface WallHitFxInput {
  /** 墙体运行时 id（wallStates key） */
  readonly wallId: string;
  /** 数值墙体类型（WALL_*） */
  readonly wallType: number;
  readonly weaponId: WeaponKind;
  readonly x: number;
  readonly y: number;
  readonly dirX?: number;
  readonly dirY?: number;
  /** 本次实际造成的伤害；0 表示被距离衰减拦下（仅极小撞击反馈，不生成弹痕） */
  readonly damage?: number;
  /** 本次结算后的墙体剩余 HP 与上限（用于受损档位切换） */
  readonly hpAfter: number;
  readonly maxHp: number;
}

export interface WallHitFxResult {
  /** 本次受击后的受损档位 0 / 1 / 2 */
  readonly level: 0 | 1 | 2;
  readonly previousLevel: 0 | 1 | 2;
  /** 档位是否跨过阈值（调用方据此刷新墙体受损贴图） */
  readonly tierChanged: boolean;
  /** 本次生成的粒子数量（0 伤害时为 0） */
  readonly particlesSpawned: number;
}

export interface WallDestroyedFxInput {
  readonly wallId: string;
  readonly wallType: number;
  /** 被毁墙体的几何（用于残骸贴花沿墙走向展开与碎块沿墙分布） */
  readonly wall: MapWall;
  /** 命中点 / 爆心（格） */
  readonly x: number;
  readonly y: number;
  readonly dirX?: number;
  readonly dirY?: number;
  /** 击毁它的武器（决定威力倍率；缺省 1） */
  readonly weaponId?: WeaponKind;
}

export interface WallFxControllerOptions {
  /** 随机种子（缺省固定值，保证同事件序列视觉可复现） */
  readonly seed?: number;
  /** 每面墙最多保留的受击弹痕数量（默认 6） */
  readonly maxHitMarksPerWall?: number;
  /** 最多保留的残骸贴花数量（默认 96） */
  readonly maxRubbleDecals?: number;
}

interface HitMarkRecord {
  readonly wallId: string;
  readonly mark: WallHitMark;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export class WallFxController {
  private readonly baseSeed: number;
  private readonly maxMarksPerWall: number;
  private readonly maxRubbles: number;
  private rng: () => number;
  private serial = 0;

  private particles: WallParticle[] = [];
  private flashes: WallFlash[] = [];
  private shocks: WallShock[] = [];
  private hitMarks: HitMarkRecord[] = [];
  private rubbles: WallRubbleRecord[] = [];
  private levels = new Map<string, 0 | 1 | 2>();

  constructor(options: WallFxControllerOptions = {}) {
    this.baseSeed = (options.seed ?? 0x51ed270b) >>> 0;
    this.maxMarksPerWall = Math.max(1, Math.round(options.maxHitMarksPerWall ?? 6));
    this.maxRubbles = Math.max(1, Math.round(options.maxRubbleDecals ?? 96));
    this.rng = wallFxRng(this.baseSeed);
  }

  /** 当前活动粒子数量 */
  get particleCount(): number {
    return this.particles.length;
  }

  /** 当前弹痕总数 */
  get hitMarkCount(): number {
    return this.hitMarks.length;
  }

  /** 当前残骸贴花数量 */
  get rubbleCount(): number {
    return this.rubbles.length;
  }

  /** 某面墙当前保留的弹痕数量 */
  hitMarksOfWall(wallId: string): number {
    return this.hitMarks.reduce((n, m) => n + (m.wallId === wallId ? 1 : 0), 0);
  }

  /** 某面墙是否留下了残骸贴花 */
  hasRubble(wallId: string): boolean {
    return this.rubbles.some((r) => r.wallId === wallId);
  }

  /** 某面墙当前记录的受损档位（默认 0） */
  damageLevelOf(wallId: string): 0 | 1 | 2 {
    return this.levels.get(wallId) ?? 0;
  }

  private nextSeed(): number {
    this.serial += 1;
    const r = Math.floor(this.rng() * 0xffffffff) >>> 0;
    return (r ^ Math.imul(this.serial, 0x9e3779b1)) >>> 0;
  }

  private addHitMark(wallId: string, mark: WallHitMark): void {
    const sameWall = this.hitMarks.filter((m) => m.wallId === wallId);
    if (sameWall.length >= this.maxMarksPerWall) {
      const oldest = sameWall[0];
      if (oldest) this.hitMarks.splice(this.hitMarks.indexOf(oldest), 1);
    }
    this.hitMarks.push({ wallId, mark });
  }

  /**
   * 记录一次墙体受击（非摧毁 / 未销毁），生成受击美术并返回受损档位变化。
   * 即使 damage 为 0 也会记录档位（不会变化）并返回结果。
   */
  registerHit(input: WallHitFxInput): WallHitFxResult {
    const prev = this.levels.get(input.wallId) ?? 0;
    const level = wallDamageLevel(input.hpAfter, input.maxHp);
    this.levels.set(input.wallId, level);
    const tierChanged = level !== prev;

    const profile = wallFxProfileOfWallType(input.wallType);
    if (!profile) {
      return { level, previousLevel: prev, tierChanged, particlesSpawned: 0 };
    }
    const damage = input.damage ?? 1;
    const power = clamp(WALL_HIT_WEAPON_POWER[input.weaponId] ?? 1, 0.45, 1.6);
    const seed = this.nextSeed();

    if (damage <= 0) {
      // 距离衰减后未破防：只留一圈极小的撞击亮斑（不产生碎屑与弹痕）
      this.flashes.push({
        x: input.x,
        y: input.y,
        radius: profile.hit.flashRadius * 0.34,
        life: profile.hit.flashLife * 0.8,
        color: profile.hit.flashColor,
        coreColor: profile.hit.coreColor,
        age: 0,
      });
      return { level, previousLevel: prev, tierChanged, particlesSpawned: 0 };
    }

    const spawn = spawnWallImpactFx({
      key: profile.key,
      x: input.x,
      y: input.y,
      ...(input.dirX !== undefined ? { dirX: input.dirX } : {}),
      ...(input.dirY !== undefined ? { dirY: input.dirY } : {}),
      power,
      seed,
      withMark: true,
    });
    this.flashes.push(spawn.flash);
    this.particles.push(...spawn.particles);
    if (spawn.hitMark) this.addHitMark(input.wallId, spawn.hitMark);
    return { level, previousLevel: prev, tierChanged, particlesSpawned: spawn.particles.length };
  }

  /**
   * 记录墙体被摧毁：清除该墙弹痕与受损档位、生成崩塌特效与永久残骸贴花。
   * 返回新增的残骸贴花记录（未知墙体类型时返回 null）。
   */
  registerDestroyed(input: WallDestroyedFxInput): WallRubbleRecord | null {
    this.hitMarks = this.hitMarks.filter((m) => m.wallId !== input.wallId);
    this.levels.delete(input.wallId);

    const profile = wallFxProfileOfWallType(input.wallType);
    if (!profile) return null;
    const geometry = wallFxGeometryOf(input.wall);
    const power = input.weaponId
      ? clamp(WALL_HIT_WEAPON_POWER[input.weaponId] ?? 1, 0.6, 1.5)
      : 1;
    const seed = this.nextSeed();
    const spawn = spawnWallDestructionFx({
      key: profile.key,
      geometry,
      x: input.x,
      y: input.y,
      ...(input.dirX !== undefined ? { dirX: input.dirX } : {}),
      ...(input.dirY !== undefined ? { dirY: input.dirY } : {}),
      power,
      seed,
    });
    this.flashes.push(spawn.flash);
    this.shocks.push(spawn.shock);
    this.particles.push(...spawn.particles);

    const rubble: WallRubbleRecord = {
      wallId: input.wallId,
      wallType: input.wallType,
      key: profile.key as WallFxKey,
      shape: geometry.shape,
      x: geometry.x,
      y: geometry.y,
      angle: geometry.angle,
      length: geometry.length,
      thickness: geometry.thickness,
      radius: geometry.radius,
      footprint: geometry.footprint,
      seed: hashWallSeed(input.wallId, 0x9e3779b9),
      age: 0,
    };
    // 同一面墙只保留最新一条残骸贴花（避免重复注册导致叠加）
    this.rubbles = this.rubbles.filter((r) => r.wallId !== input.wallId);
    this.rubbles.push(rubble);
    if (this.rubbles.length > this.maxRubbles) {
      this.rubbles.splice(0, this.rubbles.length - this.maxRubbles);
    }
    return rubble;
  }

  /** 推进 dt 秒：粒子 / 闪光 / 冲击环计时与淘汰；弹痕与残骸贴花保留 */
  update(dt: number): void {
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    if (step <= 0) return;

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i]!;
      if (p.delay > 0) {
        p.delay = Math.max(0, p.delay - step);
        continue;
      }
      p.age += step;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      // 指数阻力减速（烟尘减速更慢，会持续膨胀漂浮）
      const damp = Math.exp(-p.drag * step);
      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.rot += p.vrot * step;
      p.vrot *= Math.exp(-2.4 * step);
    }

    for (let i = this.flashes.length - 1; i >= 0; i -= 1) {
      const f = this.flashes[i]!;
      f.age += step;
      if (f.age >= f.life) this.flashes.splice(i, 1);
    }
    for (let i = this.shocks.length - 1; i >= 0; i -= 1) {
      const s = this.shocks[i]!;
      s.age += step;
      if (s.age >= s.life) this.shocks.splice(i, 1);
    }
    for (const record of this.hitMarks) record.mark.age += step;
    for (const rubble of this.rubbles) rubble.age += step;
  }

  /** 生成一份只读视觉快照（供 wallFxPaint 绘制） */
  snapshot(): WallFxSnapshot {
    const particles: WallFxParticleView[] = this.particles.map((p) => ({
      ...p,
      progress: p.delay > 0 ? 0 : clamp(p.age / Math.max(1e-6, p.life), 0, 1),
    }));
    const flashes: WallFxFlashView[] = this.flashes.map((f) => {
      const progress = clamp(f.age / Math.max(1e-6, f.life), 0, 1);
      return {
        x: f.x,
        y: f.y,
        radius: f.radius,
        color: f.color,
        coreColor: f.coreColor,
        progress,
        alpha: Math.pow(1 - progress, 1.6),
      };
    });
    const shocks: WallFxShockView[] = this.shocks.map((s) => {
      const progress = clamp(s.age / Math.max(1e-6, s.life), 0, 1);
      return {
        x: s.x,
        y: s.y,
        radius: s.radius,
        color: s.color,
        progress,
        alpha: Math.pow(1 - progress, 1.4),
      };
    });
    const hitMarks: WallHitMarkView[] = this.hitMarks.map(({ mark }) => ({
      ...mark,
      alpha: clamp(0.35 + mark.age / 0.08, 0, 1),
    }));
    return {
      particles,
      flashes,
      shocks,
      hitMarks,
      rubbles: this.rubbles,
      active: this.particles.length > 0 || this.flashes.length > 0 || this.shocks.length > 0,
    };
  }

  /** 清空全部动态粒子、弹痕、残骸贴花与受损档位，并重置随机序列 */
  reset(): void {
    this.particles = [];
    this.flashes = [];
    this.shocks = [];
    this.hitMarks = [];
    this.rubbles = [];
    this.levels.clear();
    this.serial = 0;
    this.rng = wallFxRng(this.baseSeed);
  }
}
