/**
 * 武器专属类型定义（机枪 / 轻炮 / 标准炮 / 重炮）
 *
 * 【模块边界】
 * - 本目录（src/weapons/）为独立的武器模块，与底盘完全无关：
 *   不 import '../chassis/*'、'../bridge/*'，也不依赖任何底盘型号、核心规格 x 或机动参数；
 * - 武器数值只描述“这把武器自身的物理与弹道特性”；
 * - 命中目标时，目标防御值与命中距离一律以纯数值参数传入。
 *
 * 【弹道铁律】
 * - 子弹沿直线匀速飞行，撞到墙体即被阻挡销毁（由碰撞系统处理），绝不反弹、无弹射；
 * - 本游戏不引入墙壁反弹机制。
 */

/** 四种武器的唯一标识 */
export type WeaponKind = 'machine-gun' | 'light-cannon' | 'standard-cannon' | 'heavy-cannon';

/** 命中装甲后的穿透结果等级 */
export type PenetrationLevel =
  | 'full'      // 完全击穿：有效穿深 ≥ 目标防御，造成全额伤害
  | 'partial'   // 部分击穿：穿深不足但高于未击穿下限，按穿深比折算部分伤害
  | 'blocked'   // 未击穿：穿深远低于目标防御，造成 0 伤害（炮弹直接被弹开消散，不会反弹飞行）
  | 'expired';  // 弹药失效：超过最长飞行时间对应的极限距离（射程耗尽自毁消散）

/** 武器固有规格（纯数据，所有武器共用同一结构） */
export interface WeaponSpec {
  /** 武器类型 ID */
  readonly id: WeaponKind;
  /** 中文名称：机枪 / 轻炮 / 标准炮 / 重炮 */
  readonly name: string;
  /** 一句话战术定位 */
  readonly role: string;
  /** 口径（mm，仅作设计与展示标识，不直接参与公式） */
  readonly caliberMm: number;

  /** 武器自身质量（吨）：后续用于炮塔/承载组装，纯物理属性 */
  readonly mass: number;
  /** 身管带来的惯量影响系数（身管越长越重，系数越大，基准为 1） */
  readonly inertiaFactor: number;
  /** 推荐挂载座圈类型（默认 'universal' 通用座圈，纯字符串约定） */
  readonly mountType: string;

  /** 单发满穿基础伤害（在有效穿深 ≥ 目标防御时打出的伤害） */
  readonly damage: number;
  /** 基准穿深（与目标“防御值 DEF”同一尺度比较） */
  readonly penetration: number;

  /** 弹匣内相邻两发的最小间隔（秒）。单发装填炮 magazineSize=1 时设为与 reloadTime 相同 */
  readonly fireInterval: number;
  /** 弹匣/弹链容量（发）。单发装填炮为 1 */
  readonly magazineSize: number;
  /** 弹匣打空后的装填时间（秒） */
  readonly reloadTime: number;

  /** 炮口初速（格/秒）：直线匀速飞行的恒定速度，也是命中判定的弹速 */
  readonly muzzleVelocity: number;
  /** 有效射程（格）：在该距离内无距离衰减 */
  readonly effectiveRange: number;
  /** 最长飞行时间（秒）：超过该时间后弹药自行消散失效 */
  readonly maxFlightTime: number;

  /** 单发散布半角（度）：实际射向在准星方向的 [-spreadDeg, +spreadDeg] 范围内偏移 */
  readonly spreadDeg: number;
  /** 单发后坐冲量（单位：吨·格/秒）：满足动量守恒 Δv = recoilImpulse / M */
  readonly recoilImpulse: number;
}

/** 通用弹道结算规则（集中可调的全局战斗常数） */
export interface BallisticsRules {
  /** 未击穿下限比 blockRatio：有效穿深 / 目标防御 低于该比值时未击穿（默认 0.4） */
  readonly blockRatio: number;
  /** 距离衰减过渡跨度（格）：超出有效射程后，再飞这么远就降到最低系数（默认 12 格） */
  readonly rangeFalloffSpan: number;
  /** 远端最低伤害/穿深保留系数（默认 0.25，即最低保留 25%） */
  readonly minRangeDamageFactor: number;
  /** 参考目标耐久（用于 shotsToKill / timeToKill 的默认基准，默认 1000） */
  readonly referenceTargetHp: number;
}

/** 单次命中评估参数（全部纯数值，与底盘无关） */
export interface HitOptions {
  /** 命中点与射击点的直线距离（格，默认 0） */
  readonly distance?: number;
}

/** 击杀发数与耗时评估参数 */
export interface KillOptions extends HitOptions {
  /** 目标耐久/生命值（默认取 BallisticsRules.referenceTargetHp） */
  readonly targetHp?: number;
}

/** 单次命中的完整结算结果 */
export interface HitResult {
  /** 弹药是否仍处于有效射程寿命内（未超过最长飞行距离） */
  readonly active: boolean;
  /** 穿透结果等级 */
  readonly penetrationLevel: PenetrationLevel;
  /** 是否完全击穿（penetrationLevel === 'full'） */
  readonly penetrated: boolean;
  /** 是否未击穿（penetrationLevel === 'blocked'，0 伤害但未击穿） */
  readonly blocked: boolean;
  /** 本次有效穿深（已计距离衰减） */
  readonly penetration: number;
  /** 目标防御值（传入值截断为非负） */
  readonly targetDefense: number;
  /** 穿深比 r = 有效穿深 / 目标防御（目标防御为 0 且穿深 > 0 时为 Infinity） */
  readonly penetrationRatio: number;
  /** 穿深伤害效率 η ∈ [0, 1] */
  readonly damageMultiplier: number;
  /** 距离衰减系数 k_range ∈ [0, 1] */
  readonly rangeFactor: number;
  /** 未折算穿深效率的基础伤害（damage · k_range） */
  readonly rawDamage: number;
  /** 最终实际伤害 */
  readonly damage: number;
  /** 命中时的弹速（格/秒，匀速直线飞行恒等于初速；弹药失效时为 0） */
  readonly velocity: number;
}

/** 击杀评估结果 */
export interface KillEvaluation {
  /** 需要的命中发数（无法造成伤害时为 Infinity） */
  readonly shots: number;
  /** 从第 1 发命中到第 n 发命中的耗时（秒；第 1 发即杀时为 0，无法击毁为 Infinity） */
  readonly timeToKill: number;
  /** 当前距离条件下每发实际伤害 */
  readonly damagePerShot: number;
}
