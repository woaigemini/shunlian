/**
 * 武器开炮机械反馈状态机（纯逻辑、零 DOM、零外部目录依赖）
 *
 * 用途：每次炮弹实际射出时调用 onShot()，并在每帧调用 update(dt) 取得机械反馈快照，
 * 交给 paintWeaponFire 绘制“会转动的部件 + 结构变化 + 炮口焰与抛壳”。
 *
 * 反馈曲线与火控参数（射速间隔 fireInterval、换弹时间 reloadTime、弹匣容量 magazineSize）耦合：
 * - 单发装填炮（magazineSize = 1）：击发后坐 → 炮闩后滑开膛 → 膛内推弹装填（chamberLoad 0→1）→ 后段闭膛锁紧；
 * - 弹匣武器（magazineSize > 1）：单发触发枪机往复（boltCycle）、拨弹轮棘轮步进与抛壳；弹匣打空进入换弹时舱盖开启；
 * - 供弹拨轮 / 转膛鼓轮 / 装弹链轮每次击发向下一棘位目标角步进，并以快速指数逼近产生“咔哒”转位感；
 * - 数值积分采用固定小步长子步（≤ 1/120 s），保证不同帧率下后坐与弹簧回弹曲线一致。
 */

import type { WeaponKind } from './types';
import { WEAPON_CATALOG } from './catalog';

export interface FireControlParamsLike {
  readonly fireInterval?: number;
  readonly reloadTime?: number;
  readonly magazineSize?: number;
}

export interface EjectedCasingVisual {
  readonly x: number;
  readonly y: number;
  readonly rotation: number;
  readonly alpha: number;
  readonly length: number;
  readonly width: number;
}

export interface WeaponFireVisualState {
  /** 归一化后坐量 0–1（可直接传给 paintWeapon 的 recoil） */
  readonly recoil: number;
  /** 供弹拨轮 / 转膛鼓轮 / 链轮当前角度（rad） */
  readonly feedWheelAngle: number;
  /** 炮闩/舱盖开度 0–1 */
  readonly breechOpen: number;
  /** 枪机往复行程 0–1（主要驱动机枪枪机与抛壳窗） */
  readonly boltCycle: number;
  /** 膛内装填弹体推入进度 0–1（开膛期间可见弹尾滑入） */
  readonly chamberLoad: number;
  /** 身管热积累 0–1 */
  readonly heatLevel: number;
  /** 炮口焰强度 0–1 */
  readonly muzzleFlash: number;
  /** 膛内余温发光 0–1 */
  readonly chamberGlow: number;
  /** 累计击发次数（驱动炮口焰形态逐发变化） */
  readonly shotsFired: number;
  readonly isReloading: boolean;
  readonly reloadProgress: number;
  /** 换弹完成瞬间的闭锁闪光强度 0–1（美术层用于炮闩/供弹口亮一下，无音频） */
  readonly reloadFlash?: number;
  readonly casings: readonly EjectedCasingVisual[];
}

export interface FireFeedbackControllerOptions extends FireControlParamsLike {
  /** 后坐强度倍率，默认 1 */
  readonly recoilScale?: number;
}

/** 内部弹壳对象（可变，对外只暴露只读快照） */
interface CasingBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  age: number;
  life: number;
  length: number;
  width: number;
}

/** 简易确定性 PRNG（mulberry32），避免 Math.random 导致测试不可复现 */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 各武器反馈手感参数（局部坐标均以武器枢轴为原点，与 weaponModel.ts 一致） */
interface FeelProfile {
  /** 拨弹轮/转膛鼓轮每发步进角（rad）；0 表示该武器不步进大鼓轮 */
  readonly wheelStepAngle: number;
  /** 后坐瞬时冲击速度 */
  readonly recoilKick: number;
  /** 弹簧刚度 */
  readonly springK: number;
  /** 阻尼系数 */
  readonly damping: number;
  /** 是否单发射后显著开膛 */
  readonly heavyBreechOpen: boolean;
  /** 单发最大膛热增量 */
  readonly heatPerShot: number;
  /** 炮口焰衰减速率 */
  readonly flashDecay: number;
  /** 弹壳尺寸（长 × 宽，母版单位） */
  readonly casingSize: readonly [number, number];
  /** 抛壳窗局部位置 */
  readonly ejectOrigin: readonly [number, number];
}

const FEEL_PROFILES: Readonly<Record<WeaponKind, FeelProfile>> = {
  'machine-gun': {
    wheelStepAngle: Math.PI / 3, // 拨弹轮 6 齿，每发 60°
    recoilKick: 26,
    springK: 220,
    damping: 24,
    heavyBreechOpen: false,
    heatPerShot: 0.065,
    flashDecay: 36,
    casingSize: [3.4, 1.3],
    ejectOrigin: [-7.5, -5.6],
  },
  'light-cannon': {
    wheelStepAngle: Math.PI / 2, // 四膛转轮，每发 90°
    recoilKick: 20,
    springK: 155,
    damping: 19,
    heavyBreechOpen: false, // 轻炮以转膛鼓轮换位为主
    heatPerShot: 0.2,
    flashDecay: 30,
    casingSize: [5.2, 1.9],
    ejectOrigin: [-15, -5.2],
  },
  'standard-cannon': {
    wheelStepAngle: Math.PI / 4, // 装填棘轮 45° 步进
    recoilKick: 25,
    springK: 120,
    damping: 16,
    heavyBreechOpen: true,
    heatPerShot: 0.32,
    flashDecay: 26,
    casingSize: [7.0, 2.6],
    ejectOrigin: [-17, -6.5],
  },
  'heavy-cannon': {
    wheelStepAngle: Math.PI / 4, // 装弹链轮每发 45°
    recoilKick: 30,
    springK: 88,
    damping: 14,
    heavyBreechOpen: true,
    heatPerShot: 0.46,
    flashDecay: 20,
    casingSize: [9.5, 3.8],
    ejectOrigin: [-19, -8.5],
  },
};

export class WeaponFireFeedback {
  readonly weaponId: WeaponKind;
  private readonly profile: FeelProfile;
  private readonly fireInterval: number;
  private readonly reloadTime: number;
  private readonly magazineSize: number;
  private readonly recoilScale: number;
  private readonly rng: () => number;

  private recoilPos = 0;
  private recoilVel = 0;

  private wheelAngle = 0;
  private wheelTarget = 0;
  private wheelDelayTimer = 0;
  private pendingWheelStep = 0;

  private breechOpen = 0;
  private boltPos = 0;
  private boltVel = 0;

  private heat = 0;
  private flash = 0;
  private glow = 0;
  private reloadFlash = 0;

  private shotCount = 0;
  private ammoLeft: number;

  private reloading = false;
  private reloadElapsed = 0;
  private externalReload: { active: boolean; progress: number } | null = null;

  private casings: CasingBody[] = [];
  private chamberLoadSmooth = 1;

  constructor(weaponId: WeaponKind, options: FireFeedbackControllerOptions = {}) {
    const spec = WEAPON_CATALOG[weaponId];
    const p = FEEL_PROFILES[weaponId];
    this.weaponId = weaponId;
    this.profile = p;
    this.fireInterval = Math.max(0.02, options.fireInterval ?? spec.fireInterval);
    this.reloadTime = Math.max(0, options.reloadTime ?? spec.reloadTime);
    this.magazineSize = Math.max(1, Math.round(options.magazineSize ?? spec.magazineSize));
    this.recoilScale = Math.max(0.1, options.recoilScale ?? 1);
    this.ammoLeft = this.magazineSize;
    this.rng = createRng(0x9e3779b9 ^ (weaponId.length * 7919) ^ (weaponId.charCodeAt(0) << 8));
  }

  /** 当前累计击发次数 */
  get shots(): number {
    return this.shotCount;
  }

  /** 是否已完全静止（后坐归零、炮口焰/膛温熄灭、弹壳消散、装填完成且供弹轮停止转位） */
  isSettled(): boolean {
    return (
      Math.abs(this.recoilPos) < 1e-3 &&
      this.flash < 0.01 &&
      this.glow < 0.01 &&
      this.heat < 0.005 &&
      this.breechOpen < 0.01 &&
      this.boltPos < 0.01 &&
      !this.reloading &&
      this.pendingWheelStep === 0 &&
      Math.abs(this.wheelTarget - this.wheelAngle) < 1e-3 &&
      this.casings.length === 0 &&
      this.chamberLoadSmooth > 0.99 &&
      this.reloadFlash < 0.01
    );
  }

  /** 当前绑定的火控参数（只读，供界面展示） */
  get params(): { fireInterval: number; reloadTime: number; magazineSize: number } {
    return { fireInterval: this.fireInterval, reloadTime: this.reloadTime, magazineSize: this.magazineSize };
  }

  /**
   * 每实际射出一发炮弹调用一次（不做冷却拦截，保证 1 发对应 1 次机械反馈）。
   * 游戏若自行管理装填状态，可配合 setReloadState 同步外部进度。
   */
  onShot(): void {
    this.shotCount += 1;
    this.ammoLeft = Math.max(0, this.ammoLeft - 1);

    // 1. 后坐冲量（弹簧阻尼模型在子步里积分）
    this.recoilVel += this.profile.recoilKick * this.recoilScale;
    // 2. 炮口焰瞬间拉满，膛温与膛内余温上升
    this.flash = 1;
    this.heat = Math.min(1, this.heat + this.profile.heatPerShot);
    this.glow = Math.min(1, this.glow + 0.85);

    // 3. 拨弹轮 / 转膛鼓轮转位目标（转膛炮在极短击发后延迟开始转膛，先感到后坐冲击）
    this.pendingWheelStep += this.profile.wheelStepAngle;
    this.wheelDelayTimer = this.magazineSize <= 1 ? 0.07 : 0.012;

    // 4. 枪机往复（枪机快速后拉抛壳再复进）
    this.boltVel = 42;

    // 5. 弹壳抛出（侧上方抛出翻滚，纯减速飘散，不弹跳）
    const [cl, cw] = this.profile.casingSize;
    const [ex, ey] = this.profile.ejectOrigin;
    const r1 = this.rng();
    const r2 = this.rng();
    const r3 = this.rng();
    this.casings.push({
      x: ex + (r1 - 0.5) * 1.5,
      y: ey,
      vx: -10 - r2 * 14,
      vy: -(34 + r3 * 24),
      rot: r1 * Math.PI,
      vrot: (r2 > 0.5 ? 1 : -1) * (14 + r3 * 12),
      age: 0,
      life: 0.72,
      length: cl,
      width: cw,
    });

    // 6. 装填节奏（内部弹匣模拟：弹匣打空或单发炮自动进入装填计时；外部调用 setReloadState 可覆盖）
    if (!this.externalReload) {
      if (this.magazineSize <= 1 || this.ammoLeft <= 0) {
        this.reloading = true;
        this.reloadElapsed = 0;
      }
    }
  }

  /** 由外部游戏同步装填状态：active 是否装填中，progress ∈ [0,1] 装填完成比例；传 null 交还内部管理 */
  setReloadState(state: { active: boolean; progress: number } | null): void {
    if (state) {
      this.externalReload = { active: state.active, progress: Math.min(1, Math.max(0, state.progress)) };
      return;
    }
    // 交还内部管理：按外部最后同步的进度衔接，避免外部装填结束后内部再重跑一整轮装填
    if (this.externalReload) {
      this.reloading = this.externalReload.active;
      this.reloadElapsed = this.externalReload.active ? this.externalReload.progress * this.reloadTime : 0;
    }
    this.externalReload = null;
  }

  /** 重置全部反馈状态（换武器/复位车辆时调用） */
  reset(): void {
    this.recoilPos = 0;
    this.recoilVel = 0;
    this.wheelAngle = 0;
    this.wheelTarget = 0;
    this.pendingWheelStep = 0;
    this.wheelDelayTimer = 0;
    this.breechOpen = 0;
    this.boltPos = 0;
    this.boltVel = 0;
    this.heat = 0;
    this.flash = 0;
    this.glow = 0;
    this.shotCount = 0;
    this.ammoLeft = this.magazineSize;
    this.reloading = false;
    this.reloadElapsed = 0;
    this.externalReload = null;
    this.casings = [];
    this.chamberLoadSmooth = 1;
    this.reloadFlash = 0;
  }

  /** 推进 dt 秒并返回当前视觉快照 */
  update(dt: number): Readonly<WeaponFireVisualState> {
    const clampedDt = Math.min(0.1, Math.max(0, dt));
    const steps = Math.max(1, Math.ceil(clampedDt / (1 / 120)));
    const h = steps > 0 ? clampedDt / steps : 0;

    for (let s = 0; s < steps; s += 1) this.step(h);
    return this.snapshot();
  }

  private currentReloadProgress(): number {
    if (this.externalReload) return this.externalReload.active ? this.externalReload.progress : 1;
    return this.reloading ? Math.min(1, this.reloadElapsed / Math.max(0.05, this.reloadTime)) : 1;
  }

  private step(h: number): void {
    const wasReloading = this.reloading;

    // 装填计时推进
    if (this.externalReload) {
      this.reloading = this.externalReload.active;
      if (!this.reloading) this.reloadElapsed = 0;
    } else {
      if (this.reloading) {
        this.reloadElapsed += h;
        if (this.reloadElapsed >= this.reloadTime) {
          this.reloading = false;
          this.reloadElapsed = 0;
          this.ammoLeft = this.magazineSize;
        }
      }
    }
    const progress = this.currentReloadProgress();

    // 换弹开始 / 完成瞬间的机械顿挫：炮尾与枪机各轻顿一下。
    // 冲量远小于击发后坐（约 1/6），只让换弹动作有落点与节奏，不改变装填时长或火控数值。
    if (!wasReloading && this.reloading) {
      this.recoilVel += 5 * this.recoilScale;
      this.boltVel += 6;
    } else if (wasReloading && !this.reloading) {
      this.recoilVel += 2.5 * this.recoilScale;
      this.boltVel += 3;
      // 闭锁落座闪光：只驱动武器美术层的小高光，不产生音效
      this.reloadFlash = 1;
    }

    // 拨弹轮/链轮目标角推进（延迟窗口结束后统一转位，保证先感到后坐再看到鼓轮转动）
    if (this.pendingWheelStep > 0) {
      this.wheelDelayTimer -= h;
      if (this.wheelDelayTimer <= 0) {
        this.wheelTarget += this.pendingWheelStep;
        this.pendingWheelStep = 0;
      }
    }
    // 装填时链轮/供弹机构额外缓慢卷动（弹匣装填期间持续进给）
    if (this.reloading && this.magazineSize > 1) {
      this.wheelTarget += h * 3.2;
    }
    const wheelAlpha = 1 - Math.exp(-18 * h);
    this.wheelAngle += (this.wheelTarget - this.wheelAngle) * wheelAlpha;

    // 后坐弹簧阻尼积分：m·x'' = -k·x - c·x'
    const k = this.profile.springK;
    const c = this.profile.damping;
    const acc = -k * this.recoilPos - c * this.recoilVel;
    this.recoilVel += acc * h;
    this.recoilPos += this.recoilVel * h;
    if (this.recoilPos < -0.08) {
      this.recoilPos = -0.08;
      this.recoilVel = Math.max(0, this.recoilVel);
    }
    if (Math.abs(this.recoilPos) < 1e-4 && Math.abs(this.recoilVel) < 1e-4) {
      this.recoilPos = 0;
      this.recoilVel = 0;
    }

    // 枪机往复（快速后拉、弹簧复位，连射时持续高速抖动）
    const boltAcc = -260 * this.boltPos - 19 * this.boltVel;
    this.boltVel += boltAcc * h;
    this.boltPos += this.boltVel * h;
    this.boltPos = Math.min(1.15, Math.max(0, this.boltPos));

    // 开膛曲线（结构变化：开膛 → 保持装填 → 闭膛锁紧）
    let breechTarget = 0;
    if (this.reloading) {
      if (this.magazineSize <= 1) {
        if (this.profile.heavyBreechOpen) {
          // 前 72% 装填时间完全开膛装弹，后 28% 闭膛锁紧
          breechTarget = progress < 0.72 ? 1 : Math.max(0, 1 - (progress - 0.72) / 0.24);
        } else {
          // 轻炮转膛式：小开缝配合鼓轮转位，装填中段合拢
          breechTarget = progress < 0.5 ? 0.5 : Math.max(0, 0.5 * (1 - (progress - 0.5) / 0.4));
        }
      } else {
        // 弹匣打空换弹匣：舱盖打开至装填 75%，后段扣合
        breechTarget = progress < 0.75 ? 0.65 : Math.max(0, 0.65 * (1 - (progress - 0.75) / 0.25));
      }
    }
    // 非装填状态下，重开膛炮击发后先瞬间开启（若装填由外部接管但刚击发）
    if (!this.reloading && this.magazineSize <= 1 && this.glow > 0.92 && this.profile.heavyBreechOpen) {
      breechTarget = Math.max(breechTarget, 0.85);
    }
    const openRate = breechTarget > this.breechOpen ? 28 : 24;
    this.breechOpen += (breechTarget - this.breechOpen) * (1 - Math.exp(-openRate * h));

    // 膛内装弹推入比例：装填前 72% 弹体逐渐推入膛内，之后（含闭膛阶段）留在膛内不再回退
    const loadTarget = this.reloading ? Math.min(1, progress / 0.72) : 1;
    this.chamberLoadSmooth = this.chamberLoadSmooth + (loadTarget - this.chamberLoadSmooth) * (1 - Math.exp(-22 * h));
    if (!this.reloading && this.breechOpen < 0.05) this.chamberLoadSmooth = 1;

    // 热度冷却与炮口焰/膛温衰减
    this.heat *= Math.exp(-1.5 * h);
    if (this.heat < 1e-3) this.heat = 0;
    this.flash *= Math.exp(-this.profile.flashDecay * h);
    if (this.flash < 1e-3) this.flash = 0;
    this.glow *= Math.exp(-5.2 * h);
    if (this.glow < 1e-3) this.glow = 0;
    this.reloadFlash *= Math.exp(-16 * h);
    if (this.reloadFlash < 1e-3) this.reloadFlash = 0;

    // 抛壳粒子积分（线性阻力减速与淡出，不弹跳）
    for (let i = this.casings.length - 1; i >= 0; i -= 1) {
      const c = this.casings[i];
      c.age += h;
      if (c.age >= c.life) {
        this.casings.splice(i, 1);
        continue;
      }
      const drag = Math.exp(-4.2 * h);
      c.vx *= drag;
      c.vy *= drag;
      c.x += c.vx * h;
      c.y += c.vy * h;
      c.rot += c.vrot * h;
      c.vrot *= Math.exp(-3 * h);
    }
  }

  private snapshot(): WeaponFireVisualState {
    return {
      recoil: Math.min(1.2, Math.max(0, this.recoilPos)),
      feedWheelAngle: this.wheelAngle,
      breechOpen: Math.min(1, Math.max(0, this.breechOpen)),
      boltCycle: Math.min(1, Math.max(0, this.boltPos)),
      chamberLoad: Math.min(1, Math.max(0, this.chamberLoadSmooth)),
      heatLevel: this.heat,
      muzzleFlash: this.flash,
      chamberGlow: this.glow,
      shotsFired: this.shotCount,
      isReloading: this.reloading,
      reloadProgress: Math.min(1, Math.max(0, this.currentReloadProgress())),
      reloadFlash: this.reloadFlash,
      casings: this.casings.map((c) => ({
        x: c.x,
        y: c.y,
        rotation: c.rot,
        alpha: Math.max(0, 1 - c.age / c.life),
        length: c.length,
        width: c.width,
      })),
    };
  }
}

export function createFireFeedbackController(
  weaponId: WeaponKind,
  options: FireFeedbackControllerOptions = {},
): WeaponFireFeedback {
  return new WeaponFireFeedback(weaponId, options);
}
