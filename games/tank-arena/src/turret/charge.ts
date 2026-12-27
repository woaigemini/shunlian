/**
 * 炮台蓄力齐射机制（轻炮 / 标准炮 / 重炮 / 机枪）
 *
 * 【模块边界】
 * - 属于炮台模块（src/turret/），只依赖 weapons/types 的纯类型与本地数学，不引用底盘、桥接或渲染；
 * - 参数集中在 TURRET_CHARGE_RULES 一处，模拟层（GameSim）、HUD 与平衡实验室可共同读取同一口径。
 *
 * 【玩法定义】
 * - 蓄力是独立于普通点射的第二射击模式（默认长按鼠标右键 / C 键，普通左键 / 空格射击保持不变）；
 * - 同一炮台（整块炮塔平台）共用一套蓄力系统：
 *     · 蓄力键按住时，平台上所有武器按各自 chargeTime 一起充能；
 *     · 松开时所有武器同时释放各自弹幕，消耗炮台专属蓄力弹库的 1 发蓄力弹；
 *     · 蓄力弹库与普通弹匣完全分开：蓄力不消耗普通弹药、不触发普通换弹，点射也不消耗蓄力弹；
 *     · 释放后进入炮台共享蓄力冷却（取本次参与武器中最长的 cooldown），冷却期间所有武器都不能蓄力；
 *     · 蓄满后继续按住平台 fullHoldTime 秒自动释放，避免无限保持满蓄；
 *     · 蓄力期间车体最大前进 / 后退速度 ×TURRET_CHARGE_MOVE_DEBUFF（当前 0.55），
 *       被武器命中时承伤 ×TURRET_CHARGE_HIT_VULNERABILITY（当前 1.50）；
 *       GameSim 与 balance-lab 多车模拟共用同一 debuff 口径。
 * - 不同武器可以有不同的蓄力机制与弹种（均为常规炮弹，不涉及激光 / 电磁等专属炮台内容）：
 *     · 轻炮「散射速蓄」：fan 扇形霰弹（visual = pellet），弹丸多、穿深略低、扇形最宽、蓄力最快；
 *     · 标准炮「精准齐射」：fan 标准齐射弹（visual = salvo），中等发数、扇形较窄、蓄力居中；
 *     · 重炮「重击集束」：cluster 穿甲重弹（visual = ap），弹丸少且几乎同向叠加、穿深 ×1.3、弹速略慢；
 *     · 机枪「弹幕倾泻」：fan 高速弹幕（visual = pellet），弹丸最多、单发伤害中等、蓄力最快、CD 最短。
 *
 * 【平衡标定（满蓄、单武器）】
 * - 轻炮：4 × 95 × 0.70 = 266 伤害；周期 = 1.0 蓄力 + 2.5 冷却 = 3.5s，蓄力 DPS ≈ 76.0（普通 111.8，-32.0%）；
 * - 标准炮：4 × 240 × 0.50 = 480 伤害；周期 = 1.4 + 5.5 = 6.9s，蓄力 DPS ≈ 69.6（普通 240/2.2 ≈ 109.1，-36.2%）；
 * - 重炮：3 × 520 × 0.60 = 936 伤害；周期 = 1.8 + 4.8 = 6.6s，蓄力 DPS ≈ 141.8（普通 192.6，-26.4%）；
 * - 机枪：20 × 20 × 0.90 = 360 伤害；周期 = 0.9 + 3.0 = 3.9s，蓄力 DPS ≈ 92.3（普通持续 ≈ 142.9，-35.4%）。
 * 即：单武器持续 DPS 明显低于普通射击（约 -26.4% ～ -36.2%），把输出压缩到 1 帧齐射的爆发窗口，
 * 用“蓄力期间无法点射 + 扇形散布 + 共享冷却”换取爆发、弹药效率与多武器组合收益。
 *
 * 【副武器联动】
 * 副武器的射速惩罚（fireInterval 变长）同样作用于蓄力：蓄力时间与冷却按
 * rateScale = 基准 fireInterval / 实际 fireInterval 放大（副武器 0.5 射速 → 蓄力节奏 ×2），
 * 防止双炮构筑通过蓄力绕过副武器惩罚。
 */

import type { WeaponKind } from '../weapons/types';

/** 炮台专属蓄力弹库容量：每次蓄力齐射消耗 1 发，冷却结束后补满 */
export const TURRET_CHARGE_MAGAZINE = 1;

/** 平台最短蓄力时间（秒）：低于该时长的误触直接取消，不消耗蓄力弹、不触发冷却 */
export const TURRET_CHARGE_MIN_HOLD = 0.12;

/** 蓄力期间车体移速倍率（debuff）：蓄力时平台占用动力/传动资源，车体只能低速蠕动 */
export const TURRET_CHARGE_MOVE_DEBUFF = 0.55;

/** 蓄力期间受击伤害倍率（debuff）：蓄力露出破绽，被命中时承伤 ×1.50 */
export const TURRET_CHARGE_HIT_VULNERABILITY = 1.5;

/** 单种武器的蓄力参数（全部为未计副武器惩罚的基准值） */
export interface TurretChargeSpec {
  /** 机制短名（HUD / 调试读数用） */
  readonly label: string;
  /** 齐射弹道图案：fan = 扇形展开；cluster = 集束（弹丸几乎沿同一方向） */
  readonly pattern: 'fan' | 'cluster';
  /** 蓄力弹体视觉种类（区别于普通炮弹：霰弹 / 齐射弹 / 穿甲重弹） */
  readonly visual: 'pellet' | 'salvo' | 'ap';
  /** 从零蓄到满所需时间（秒） */
  readonly chargeTime: number;
  /** 最小蓄力时间（秒）：低于该时长松开视为普通单发 */
  readonly minChargeTime: number;
  /** 最小蓄力档的弹丸数 */
  readonly minShots: number;
  /** 满蓄档的弹丸数 */
  readonly maxShots: number;
  /** 每枚弹丸的伤害倍率（相对 WeaponSpec.damage） */
  readonly damageScale: number;
  /** 每枚弹丸的穿深倍率（蓄力弹可以是不同弹种，不沿用普通弹穿深） */
  readonly penetrationScale: number;
  /** 弹速倍率（重弹更慢 / 霰弹略慢） */
  readonly speedScale: number;
  /** 齐射扇形半角（度）：fan 模式为展开半角；cluster 模式为微小散布上限 */
  readonly spreadDeg: number;
  /** 蓄力冷却（秒）：从齐射释放后开始计时（平台内多武器取最大值） */
  readonly cooldown: number;
  /** 满蓄后允许继续保持的时间（秒），超时自动释放（平台内多武器取最大值） */
  readonly fullHoldTime: number;
}

/**
 * 炮台蓄力参数表。
 * 四种武器都有各自的蓄力机制，但同一炮台平台共享蓄力弹库与蓄力冷却。
 */
export const TURRET_CHARGE_RULES: Readonly<Record<WeaponKind, TurretChargeSpec>> = Object.freeze({
  // 机枪：弹幕倾泻 —— 高速小弹丸扇形弹幕，蓄力最快、弹丸最多、CD 最短
  'machine-gun': Object.freeze({
    label: '弹幕倾泻',
    pattern: 'fan',
    visual: 'pellet',
    chargeTime: 0.9,
    minChargeTime: 0.12,
    minShots: 8,
    maxShots: 20,
    damageScale: 0.9,
    penetrationScale: 0.85,
    speedScale: 1.05,
    spreadDeg: 5.2,
    cooldown: 3.0,
    fullHoldTime: 0.35,
  }),
  // 轻炮：散射速蓄 —— 发射霰弹式小弹丸（穿深略低），蓄得快、CD 短、扇形最宽
  'light-cannon': Object.freeze({
    label: '散射速蓄',
    pattern: 'fan',
    visual: 'pellet',
    chargeTime: 1.0,
    minChargeTime: 0.15,
    minShots: 2,
    maxShots: 4,
    damageScale: 0.7,
    penetrationScale: 0.85,
    speedScale: 0.95,
    spreadDeg: 3.6,
    cooldown: 2.5,
    fullHoldTime: 0.4,
  }),
  // 标准炮：精准齐射 —— 发射标准齐射弹（参数与普通弹一致），蓄力与 CD 居中、扇形较窄
  'standard-cannon': Object.freeze({
    label: '精准齐射',
    pattern: 'fan',
    visual: 'salvo',
    chargeTime: 1.4,
    minChargeTime: 0.2,
    minShots: 2,
    maxShots: 4,
    damageScale: 0.5,
    penetrationScale: 1,
    speedScale: 1,
    spreadDeg: 1.8,
    cooldown: 5.5,
    fullHoldTime: 0.6,
  }),
  // 重炮：重击集束 —— 发射穿甲重弹（穿深 ×1.3、弹速略慢），蓄得最慢、CD 最长、几乎沿同一方向叠加
  'heavy-cannon': Object.freeze({
    label: '重击集束',
    pattern: 'cluster',
    visual: 'ap',
    chargeTime: 1.8,
    minChargeTime: 0.25,
    minShots: 2,
    maxShots: 3,
    damageScale: 0.6,
    penetrationScale: 1.3,
    speedScale: 0.9,
    spreadDeg: 0.9,
    cooldown: 4.8,
    fullHoldTime: 0.8,
  }),
});

/** 取某武器的蓄力参数；空炮塔返回 null */
export function getTurretChargeSpec(weaponId: WeaponKind | null): TurretChargeSpec | null {
  if (weaponId === null) return null;
  return TURRET_CHARGE_RULES[weaponId] ?? null;
}

/**
 * 按蓄力进度比例 [0,1] 计算弹丸数：
 * - 低于 minChargeTime / chargeTime 比例返回 1；
 * - 从最小蓄力比例到满蓄线性映射 minShots → maxShots（四舍五入取整）。
 * 用比例而不是绝对秒数，保证副武器蓄力时间被拉长后档位仍然一致。
 */
export function chargeShotCountByRatio(spec: TurretChargeSpec, ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  const minRatio = spec.chargeTime > 0 ? spec.minChargeTime / spec.chargeTime : 0;
  if (ratio < minRatio) return 1;
  const progress = Math.min(1, Math.max(0, (ratio - minRatio) / Math.max(1e-9, 1 - minRatio)));
  const shots = spec.minShots + (spec.maxShots - spec.minShots) * progress;
  return Math.max(1, Math.round(shots));
}

/** 蓄力时长（秒）对应的弹丸数（按武器基准蓄力时间换算比例） */
export function chargeShotCount(spec: TurretChargeSpec, chargeElapsed: number): number {
  if (!Number.isFinite(chargeElapsed) || chargeElapsed <= 0) return 1;
  return chargeShotCountByRatio(spec, chargeElapsed / Math.max(1e-9, spec.chargeTime));
}

/** 蓄力进度 [0,1]（用于 HUD 进度环） */
export function chargeProgress(spec: TurretChargeSpec, chargeElapsed: number): number {
  if (spec.chargeTime <= 0) return 1;
  return Math.min(1, Math.max(0, chargeElapsed / spec.chargeTime));
}

/**
 * 齐射弹道偏移（弧度数组，未加基础射向）：
 * - shots ≤ 1 时返回 [0]；
 * - fan：多枚弹丸在 [-spreadDeg, +spreadDeg] 内均匀展开（轻炮 / 标准炮 / 机枪）；
 * - cluster：弹丸几乎沿同一方向叠加，仅叠加 spreadDeg 上限内的轻微随机抖动（重炮）；
 * - 非确定性模式叠加少量抖动，确定性模式（P2P 锁步）抖动为 0，保证双方模拟一致。
 */
export function chargeFanOffsets(
  shots: number,
  spreadDeg: number,
  deterministic: boolean,
  rng: () => number = Math.random,
  pattern: 'fan' | 'cluster' = 'fan',
): number[] {
  const count = Math.max(1, Math.round(shots));
  if (count <= 1) return [0];
  const maxRad = (Math.max(0, spreadDeg) * Math.PI) / 180;
  const jitter = deterministic ? 0 : (0.22 * Math.PI) / 180;
  const offsets: number[] = [];
  if (pattern === 'cluster') {
    for (let i = 0; i < count; i += 1) {
      const j = jitter > 0 ? (rng() * 2 - 1) * Math.min(maxRad, jitter) : 0;
      offsets.push(j);
    }
    return offsets;
  }
  const step = (maxRad * 2) / (count - 1);
  for (let i = 0; i < count; i += 1) {
    const base = -maxRad + step * i;
    const j = jitter > 0 ? (rng() * 2 - 1) * jitter : 0;
    offsets.push(base + j);
  }
  return offsets;
}

/**
 * 副武器 / 主武器协同惩罚对蓄力节奏的放大系数：
 * rateScale = 基准射击间隔 / 实际射击间隔。
 * 副武器射速 ×0.5 → rateScale 0.5 → 蓄力时间与冷却 ×2；
 * 主武器带 1 门副武器（射速 ×0.8）→ rateScale 0.8 → 蓄力节奏 ×1.25。
 */
export function chargeRateScale(baseFireInterval: number, effectiveFireInterval: number): number {
  if (!(baseFireInterval > 0) || !(effectiveFireInterval > 0)) return 1;
  return Math.min(2, Math.max(0.1, baseFireInterval / effectiveFireInterval));
}