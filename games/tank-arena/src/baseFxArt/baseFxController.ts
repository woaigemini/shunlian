/**
 * 基地受击与爆炸美术控制器（纯逻辑、零 DOM、零 Canvas 依赖）
 *
 * 与 mapArt/wallFx、weapons/fireFeedback 同一设计范式：外部只喂「事件 + dt」，
 * 控制器维护「受击爆点 / 炮塔殉爆 / 阶段跃迁 / 摧毁爆炸 / 永久焦痕 / 环境战损粒子 /
 * 血条闪白 / 镜头震动」并逐帧输出只读快照交给 baseFxPaint 绘制。
 *
 * 生命周期：
 * - registerBaseHit：基地受击 → 击穿 / 未击穿爆点（按炮弹入射方向旋转）+ 血条闪白 + 镜头震动；
 *   依据 hpAfter 换算受损档位，跨过 70% / 40% / 15% 阈值时追加一次阶段跃迁（受损 / 重创 / 濒毁）；
 * - registerTurretHit：炮塔受击 → 缩小版爆点；destroyedNow 时追加炮塔殉爆爆点；
 * - registerBaseDestroyed：基地被毁 → 8 帧爆炸翻转书 + 永久焦痕 + 强镜头震动，并把档位记为已毁；
 * - update(dt, sources)：推进全部动态特效的年龄与寿命，按当前档位持续生成环境战损粒子
 *   （烟团 / 余烬 / 阵营色电弧），推进闪白与震动衰减；焦痕永久保留并随时间冷却余温；
 * - shakeOffset()：本帧镜头震动偏移（px），供渲染层在屏幕 / 世界变换前叠加；
 * - barFlash(side)：血条闪白强度 0–1（命中瞬间为 1，随时间衰减到 0）；
 * - snapshot()：只读快照（数组浅拷贝），供 baseFxPaint 绘制；
 * - reset()：清空全部状态并重置随机序列（切图 / 重开对局）。
 */

import type { BaseSide } from '../base';
import { baseDamageLevel, type BaseDamageLevel } from '../baseArt/baseArtModel';
import {
  BASE_AMBIENT_RULES,
  BASE_BREACH_STATES,
  BASE_EXPLOSION_LIFE,
  BASE_FX_FEEDBACK,
  BASE_FX_PX_PER_CELL,
  BASE_TURRET_BURST,
  baseAmbientRule,
  baseBreachLevelFor,
  baseFxShakeFor,
  baseHitImpactLife,
  baseHitImpactScale,
  baseHitKindFor,
  baseScorchHeat,
  type BaseFxBreachLevel,
  type BaseFxHitKind,
} from './baseFxArtModel';

const TAU = Math.PI * 2;
const SIDES: readonly BaseSide[] = ['player', 'enemy'];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ───────────────────────── 记录类型 ───────────────────────── */

export interface BaseFxHitRecord {
  readonly id: number;
  readonly side: BaseSide;
  readonly kind: BaseFxHitKind;
  /** 受击点（世界格坐标） */
  readonly x: number;
  readonly y: number;
  /** 旋转：炮弹入射方向（从受击点指向基地核心） */
  readonly rotation: number;
  /** 相对基地受击标准尺寸（母版 128）的缩放 */
  readonly scale: number;
  age: number;
  readonly life: number;
}

export interface BaseFxTurretBurstRecord {
  readonly id: number;
  readonly side: BaseSide;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  age: number;
  readonly life: number;
  readonly seed: number;
}

export interface BaseFxBreachRecord {
  readonly id: number;
  readonly side: BaseSide;
  readonly level: BaseFxBreachLevel;
  /** 基地核心中心（世界格坐标） */
  readonly x: number;
  readonly y: number;
  age: number;
  readonly life: number;
  readonly seed: number;
}

export interface BaseFxExplosionRecord {
  readonly id: number;
  readonly side: BaseSide;
  /** 基地核心中心（世界格坐标） */
  readonly x: number;
  readonly y: number;
  age: number;
  readonly life: number;
  readonly seed: number;
}

export interface BaseFxScorchRecord {
  readonly id: number;
  readonly side: BaseSide;
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  age: number;
  heat: number;
  readonly seed: number;
}

export type BaseFxAmbientKind = 'smoke' | 'ember' | 'arc';

export interface BaseFxAmbientParticle {
  readonly id: number;
  readonly side: BaseSide;
  readonly kind: BaseFxAmbientKind;
  /** 世界格坐标（smoke / ember 为当前位置；arc 为基地核心中心） */
  x: number;
  y: number;
  readonly vx: number;
  readonly vy: number;
  age: number;
  readonly life: number;
  /** smoke / ember：半径（母版 px）；arc：外端半径（母版 px） */
  readonly size: number;
  /** arc：方向角（rad）；smoke / ember：出生角 */
  readonly angle: number;
  readonly seed: number;
}

export interface BaseAmbientSource {
  readonly side: BaseSide;
  readonly x: number;
  readonly y: number;
  readonly level: BaseDamageLevel;
  readonly alive: boolean;
}

export interface BaseFxSnapshot {
  readonly hits: readonly BaseFxHitRecord[];
  readonly turretBursts: readonly BaseFxTurretBurstRecord[];
  readonly breaches: readonly BaseFxBreachRecord[];
  readonly explosions: readonly BaseFxExplosionRecord[];
  readonly scorches: readonly BaseFxScorchRecord[];
  readonly ambient: readonly BaseFxAmbientParticle[];
  readonly barFlash: Readonly<Record<BaseSide, number>>;
  readonly active: boolean;
  readonly clock: number;
}

/* ───────────────────────── 输入类型 ───────────────────────── */

export interface BaseHitInput {
  readonly side: BaseSide;
  /** 受击点（世界格坐标） */
  readonly x: number;
  readonly y: number;
  /** 基地核心中心（世界格坐标） */
  readonly centerX: number;
  readonly centerY: number;
  readonly penetrated: boolean;
  readonly blocked: boolean;
  readonly damage: number;
  readonly hpAfter: number;
  readonly maxHp: number;
  readonly alive: boolean;
}

export interface BaseHitResult {
  readonly kind: BaseFxHitKind;
  readonly level: BaseDamageLevel;
  readonly previousLevel: BaseDamageLevel;
  /** 本次受击是否触发阶段跃迁（1 受损 / 2 重创 / 3 濒毁；未触发为 null） */
  readonly breach: BaseFxBreachLevel | null;
}

export interface BaseTurretHitInput {
  readonly side: BaseSide;
  readonly turretIndex: number;
  readonly x: number;
  readonly y: number;
  readonly penetrated: boolean;
  readonly blocked: boolean;
  readonly damage: number;
  readonly destroyedNow: boolean;
  /** 基地核心中心（可选，用于把受击爆点旋转到入射方向） */
  readonly centerX?: number;
  readonly centerY?: number;
}

export interface BaseDestroyedInput {
  readonly side: BaseSide;
  readonly x: number;
  readonly y: number;
}

export interface BaseFxControllerOptions {
  readonly seed?: number;
  readonly maxScorches?: number;
  readonly ambientMaxParticles?: number;
}

/* ───────────────────────── 控制器 ───────────────────────── */

export class BaseFxController {
  private readonly baseSeed: number;
  private readonly maxScorches: number;
  private readonly ambientMaxParticles: number;
  private rng: () => number;
  private serial = 0;
  private shakeSerial = 0;
  private clock = 0;

  private hits: BaseFxHitRecord[] = [];
  private turretBursts: BaseFxTurretBurstRecord[] = [];
  private breaches: BaseFxBreachRecord[] = [];
  private explosions: BaseFxExplosionRecord[] = [];
  private scorches: BaseFxScorchRecord[] = [];
  private ambient: BaseFxAmbientParticle[] = [];

  private readonly levels = new Map<BaseSide, BaseDamageLevel>();
  private readonly flash: Record<BaseSide, { age: number; life: number }> = {
    player: { age: 0, life: 0 },
    enemy: { age: 0, life: 0 },
  };
  private shake = { amp: 0, age: 0, life: 0, seed: 1 };
  private ambientSources: BaseAmbientSource[] = [];
  private readonly ambientAcc: Record<BaseSide, { smoke: number; ember: number; arc: number }> = {
    player: { smoke: 0, ember: 0, arc: 0 },
    enemy: { smoke: 0, ember: 0, arc: 0 },
  };

  constructor(options: BaseFxControllerOptions = {}) {
    this.baseSeed = (options.seed ?? 0x0b45f0) >>> 0;
    this.maxScorches = Math.max(1, Math.round(options.maxScorches ?? BASE_FX_FEEDBACK.maxScorches));
    this.ambientMaxParticles = Math.max(
      8,
      Math.round(options.ambientMaxParticles ?? BASE_FX_FEEDBACK.ambientMaxParticles),
    );
    this.rng = mulberry32(this.baseSeed);
  }

  /* ───────── 只读状态 ───────── */

  get hitCount(): number {
    return this.hits.length;
  }
  get turretBurstCount(): number {
    return this.turretBursts.length;
  }
  get breachCount(): number {
    return this.breaches.length;
  }
  get explosionCount(): number {
    return this.explosions.length;
  }
  get scorchCount(): number {
    return this.scorches.length;
  }
  get ambientCount(): number {
    return this.ambient.length;
  }
  get active(): boolean {
    return (
      this.hits.length > 0 ||
      this.turretBursts.length > 0 ||
      this.breaches.length > 0 ||
      this.explosions.length > 0 ||
      this.ambient.length > 0 ||
      this.currentShakeAmplitude() > 0 ||
      this.barFlash('player') > 0 ||
      this.barFlash('enemy') > 0
    );
  }
  /** 当前档位记录（未受击过的基地缺省 0） */
  levelOf(side: BaseSide): BaseDamageLevel {
    return this.levels.get(side) ?? 0;
  }

  private nextSeed(): number {
    return Math.floor(this.rng() * 0xffffffff) >>> 0;
  }

  private startFlash(side: BaseSide, life: number): void {
    const cur = this.flash[side];
    const remain = cur.life > 0 ? Math.max(0, 1 - cur.age / cur.life) * cur.life : 0;
    if (life >= remain) {
      this.flash[side] = { age: 0, life };
    }
  }

  private setShake(amp: number, life: number): void {
    const remain = this.currentShakeAmplitude();
    if (amp >= remain) {
      this.shake.amp = amp;
      this.shake.age = 0;
      this.shake.life = Math.max(0.01, life);
      this.shake.seed = ++this.shakeSerial;
    }
  }

  private currentShakeAmplitude(): number {
    if (this.shake.life <= 0 || this.shake.age >= this.shake.life) return 0;
    const t = clamp01(this.shake.age / this.shake.life);
    return this.shake.amp * Math.pow(1 - t, 2);
  }

  /** 本帧镜头震动偏移（px）：随 dt 推进确定性衰减，返回 (0,0) 表示无震动 */
  shakeOffset(): { x: number; y: number } {
    const amp = this.currentShakeAmplitude();
    if (amp <= 0) return { x: 0, y: 0 };
    const ph = this.clock * 62;
    const s = this.shake.seed * 1.37;
    return {
      x: Math.sin(ph * 1.31 + s) * amp,
      y: Math.cos(ph * 1.73 + s * 1.7) * amp * 0.82,
    };
  }

  /** 血条闪白强度 0–1（命中瞬间为 1，随 barFlashLife 衰减） */
  barFlash(side: BaseSide): number {
    const f = this.flash[side];
    if (f.life <= 0 || f.age >= f.life) return 0;
    return clamp01(1 - f.age / f.life);
  }

  /* ───────── 事件入口 ───────── */

  /** 基地受击：爆点 + 闪白 + 震动 + 受损档位跃迁检测 */
  registerBaseHit(input: BaseHitInput): BaseHitResult {
    const kind = baseHitKindFor(input.penetrated, input.blocked);
    const rotation = Math.atan2(input.centerY - input.y, input.centerX - input.x);
    const scale = baseHitImpactScale(kind) * (input.damage > 0 ? 1 : 0.84);
    this.hits.push({
      id: ++this.serial,
      side: input.side,
      kind,
      x: input.x,
      y: input.y,
      rotation,
      scale,
      age: 0,
      life: baseHitImpactLife(kind),
    });

    const previousLevel = this.levels.get(input.side) ?? 0;
    const level = baseDamageLevel(input.hpAfter, input.maxHp, input.alive);
    let breach: BaseFxBreachLevel | null = null;
    if (level > previousLevel && level <= 3) {
      const next = baseBreachLevelFor(previousLevel, level);
      if (next) {
        breach = next;
        const model = BASE_BREACH_STATES[next];
        this.breaches.push({
          id: ++this.serial,
          side: input.side,
          level: next,
          x: input.centerX,
          y: input.centerY,
          age: 0,
          life: model.life,
          seed: this.nextSeed(),
        });
      }
    }
    this.levels.set(input.side, level);

    this.startFlash(input.side, BASE_FX_FEEDBACK.barFlashLife);
    const hitShake = baseFxShakeFor(kind) * (input.damage > 0 ? 1 : 0.6);
    if (breach) {
      const model = BASE_BREACH_STATES[breach];
      this.setShake(Math.max(hitShake, model.shake), Math.max(BASE_FX_FEEDBACK.shakeLife, model.life * 0.62));
    } else {
      this.setShake(hitShake, BASE_FX_FEEDBACK.shakeLife);
    }
    return { kind, level, previousLevel, breach };
  }

  /** 炮塔受击：缩小版爆点；destroyedNow 时追加炮塔殉爆爆点 */
  registerTurretHit(input: BaseTurretHitInput): void {
    const kind = baseHitKindFor(input.penetrated, input.blocked);
    const rotation =
      input.centerX !== undefined && input.centerY !== undefined
        ? Math.atan2(input.centerY - input.y, input.centerX - input.x)
        : 0;
    const scale =
      BASE_FX_FEEDBACK.turretImpactScale *
      (kind === 'penetrate' ? 1 : 0.9) *
      (input.damage > 0 ? 1 : 0.85);
    this.hits.push({
      id: ++this.serial,
      side: input.side,
      kind,
      x: input.x,
      y: input.y,
      rotation,
      scale,
      age: 0,
      life: baseHitImpactLife(kind) * 0.88,
    });
    this.startFlash(input.side, BASE_FX_FEEDBACK.barFlashLife * 0.7);

    if (input.destroyedNow) {
      this.turretBursts.push({
        id: ++this.serial,
        side: input.side,
        x: input.x,
        y: input.y,
        rotation: this.rng() * TAU,
        age: 0,
        life: BASE_TURRET_BURST.life,
        seed: this.nextSeed(),
      });
      this.setShake(BASE_FX_FEEDBACK.shakeTurretBurst, BASE_FX_FEEDBACK.shakeLife);
    } else {
      const hitShake =
        kind === 'penetrate' ? BASE_FX_FEEDBACK.shakeTurretHitPenetrate : BASE_FX_FEEDBACK.shakeTurretHitDeflect;
      this.setShake(hitShake * (input.damage > 0 ? 1 : 0.6), BASE_FX_FEEDBACK.shakeLife * 0.8);
    }
  }

  /** 基地被摧毁：8 帧爆炸 + 永久焦痕 + 强震动 */
  registerBaseDestroyed(input: BaseDestroyedInput): void {
    this.explosions.push({
      id: ++this.serial,
      side: input.side,
      x: input.x,
      y: input.y,
      age: 0,
      life: BASE_EXPLOSION_LIFE,
      seed: this.nextSeed(),
    });
    this.scorches.push({
      id: ++this.serial,
      side: input.side,
      x: input.x,
      y: input.y,
      rotation: this.rng() * TAU,
      age: 0,
      heat: 1,
      seed: this.nextSeed(),
    });
    while (this.scorches.length > this.maxScorches) this.scorches.shift();
    this.levels.set(input.side, 4);
    this.startFlash(input.side, 0.9);
    this.setShake(BASE_FX_FEEDBACK.shakeDestroyed, BASE_FX_FEEDBACK.explodeShakeLife);
  }

  /* ───────── 每帧推进 ───────── */

  /**
   * 推进 dt 秒：动态特效老化 / 过期移除、焦痕冷却、环境战损粒子发射、闪白与震动衰减。
   * sources 为双方基地当前状态（缺省沿用上一次传入）；基地档位 ≥ 1 时按规则持续生成烟团 / 余烬 / 电弧。
   */
  update(dt: number, sources?: readonly BaseAmbientSource[]): void {
    const step = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (step <= 0) return;
    this.clock += step;

    for (const h of this.hits) h.age += step;
    this.hits = this.hits.filter((h) => h.age < h.life);
    for (const t of this.turretBursts) t.age += step;
    this.turretBursts = this.turretBursts.filter((t) => t.age < t.life);
    for (const b of this.breaches) b.age += step;
    this.breaches = this.breaches.filter((b) => b.age < b.life);
    for (const e of this.explosions) e.age += step;
    this.explosions = this.explosions.filter((e) => e.age < e.life);
    for (const s of this.scorches) {
      s.age += step;
      s.heat = baseScorchHeat(s.age);
    }

    for (const p of this.ambient) {
      p.age += step;
      p.x += p.vx * step;
      p.y += p.vy * step;
    }
    this.ambient = this.ambient.filter((p) => p.age < p.life);

    for (const side of SIDES) {
      const f = this.flash[side];
      if (f.life > 0 && f.age < f.life) f.age += step;
    }
    if (this.shake.life > 0 && this.shake.age < this.shake.life) {
      this.shake.age += step;
      if (this.shake.age >= this.shake.life) this.shake.amp = 0;
    }

    if (sources) {
      this.ambientSources = sources.map((s) => ({ ...s }));
    }
    const emitDt = Math.min(step, 0.1);
    for (const src of this.ambientSources) {
      const rule = baseAmbientRule(src.level);
      if (rule.smokePerSecond <= 0 && rule.emberPerSecond <= 0 && rule.arcPerSecond <= 0) continue;
      const acc = this.ambientAcc[src.side];
      acc.smoke += rule.smokePerSecond * emitDt;
      acc.ember += rule.emberPerSecond * emitDt;
      acc.arc += rule.arcPerSecond * emitDt;
      while (acc.smoke >= 1) {
        acc.smoke -= 1;
        this.spawnAmbientSmoke(src, rule.smokeSize);
      }
      while (acc.ember >= 1) {
        acc.ember -= 1;
        this.spawnAmbientEmber(src, rule.emberSize);
      }
      while (acc.arc >= 1) {
        acc.arc -= 1;
        this.spawnAmbientArc(src);
      }
    }
  }

  private pushAmbient(particle: BaseFxAmbientParticle): void {
    this.ambient.push(particle);
    while (this.ambient.length > this.ambientMaxParticles) this.ambient.shift();
  }

  private spawnAmbientSmoke(src: BaseAmbientSource, size: number): void {
    const a = this.rng() * TAU;
    const r0 = 14 + this.rng() * 36;
    const drift = 0.16 + this.rng() * 0.2;
    this.pushAmbient({
      id: ++this.serial,
      side: src.side,
      kind: 'smoke',
      x: src.x + (Math.cos(a) * r0) / BASE_FX_PX_PER_CELL,
      y: src.y + (Math.sin(a) * r0) / BASE_FX_PX_PER_CELL,
      vx: Math.cos(a) * drift,
      vy: Math.sin(a) * drift * 0.7 - 0.32,
      age: 0,
      life: 1.5 + this.rng() * 1.0,
      size: size * (0.8 + this.rng() * 0.5),
      angle: a,
      seed: this.rng(),
    });
  }

  private spawnAmbientEmber(src: BaseAmbientSource, size: number): void {
    const a = this.rng() * TAU;
    const r0 = 18 + this.rng() * 42;
    const speed = 0.35 + this.rng() * 0.55;
    this.pushAmbient({
      id: ++this.serial,
      side: src.side,
      kind: 'ember',
      x: src.x + (Math.cos(a) * r0) / BASE_FX_PX_PER_CELL,
      y: src.y + (Math.sin(a) * r0) / BASE_FX_PX_PER_CELL,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed * 0.7 - 0.5,
      age: 0,
      life: 0.45 + this.rng() * 0.55,
      size: size * (0.7 + this.rng() * 0.6),
      angle: a,
      seed: this.rng(),
    });
  }

  private spawnAmbientArc(src: BaseAmbientSource): void {
    const a = this.rng() * TAU;
    this.pushAmbient({
      id: ++this.serial,
      side: src.side,
      kind: 'arc',
      x: src.x,
      y: src.y,
      vx: 0,
      vy: 0,
      age: 0,
      life: 0.12 + this.rng() * 0.1,
      size: 40 + this.rng() * 22,
      angle: a,
      seed: this.rng(),
    });
  }

  /* ───────── 快照与重置 ───────── */

  snapshot(): BaseFxSnapshot {
    return {
      hits: [...this.hits],
      turretBursts: [...this.turretBursts],
      breaches: [...this.breaches],
      explosions: [...this.explosions],
      scorches: [...this.scorches],
      ambient: [...this.ambient],
      barFlash: { player: this.barFlash('player'), enemy: this.barFlash('enemy') },
      active: this.active,
      clock: this.clock,
    };
  }

  /** 清空全部状态并重置随机序列与档位记录（切图 / 重开对局） */
  reset(): void {
    this.hits = [];
    this.turretBursts = [];
    this.breaches = [];
    this.explosions = [];
    this.scorches = [];
    this.ambient = [];
    this.levels.clear();
    for (const side of SIDES) {
      this.flash[side] = { age: 0, life: 0 };
      this.ambientAcc[side] = { smoke: 0, ember: 0, arc: 0 };
    }
    this.shake = { amp: 0, age: 0, life: 0, seed: 1 };
    this.ambientSources = [];
    this.rng = mulberry32(this.baseSeed);
    this.serial = 0;
    this.shakeSerial = 0;
    this.clock = 0;
  }
}

/** 环境战损规则表（供预览页 / 测试读取） */
export const BASE_FX_AMBIENT_RULES = BASE_AMBIENT_RULES;
