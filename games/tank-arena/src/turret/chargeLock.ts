/**
 * 蓄力锁定（探测器 → 蓄力齐射的火控衔接）
 *
 * 【模块定位】
 * - 属于炮台模块（src/turret/），纯数据 + 纯函数，不引用 GameSim / 渲染 / DOM，
 *   可在 Node 直接测试；
 * - 输入是探测器帧 DetectorFrame（./detector.ts），输出是“蓄力期间可以自瞄的锁定点”；
 * - 探测器负责“看见什么”，本模块负责“挑一个能用于蓄力火控的接触”，
 *   GameSim 负责把锁定点作为蓄力期间的瞄准点
 *   （平台仍按自身方向机转速转向，不做瞬时锁头）。
 *
 * 【联动规则】
 * - 只有 contact.targetClass === 'vehicle' 的接触参与锁定：
 *   星（star）/ 基地（base）不是蓄力目标；
 * - 红外：iff 恒为 'unknown'（无 IFF），规则只按“车辆接触”锁定——1v1 中它就是敌方，
 *   但团队模式可能锁到友军车辆；这是“精确位置 + 无 IFF”的既有设计代价；
 * - 雷达：iff === 'enemy' 才锁定（有 IFF，绝不锁友军 / 中立星）；
 *   但接触坐标是极坐标量化圆点，
 *   存在约 2.0–3.3 格误差与最多 1 个脉冲周期（1.0s）的滞后——
 *   锁定是“朝那个方向打”，不是精确点名；
 * - 只能用“新鲜”接触：红外 maxContactAge = 0.5s（= contactHold）；
 *   雷达 = 1.0s（= 1 个脉冲周期，
 *   比 2.0s 记忆更严格，避免拿两圈前的旧点当火控）；
 * - 多个候选：选距探测器中心最近的车辆接触；同距选 detectedAt 更新的
 *   （并列时保持航迹号顺序，确定性）。
 *
 * 【平衡口径】
 * - 锁定不改变武器参数、不增加伤害，只把蓄力弹幕的基准射向
 *   从“鼠标点”改为“接触点”；
 * - 蓄力本身的持续 DPS 已比普通射击低 26.4%–36.2%（见 ./charge.ts），锁定是对
 *   “蓄力窗口 + 探测器冷却 + 占用一个操作键”组合的命中补偿；
 * - 平台转速仍是硬约束（默认转盘 55–100°/s，3 星最高 +15.8%），锁定不会瞬间转头；
 * - 红外 2.0s 探测 / 3.0s 冷却、雷达 2.5s / 4.5s：
 *   最慢的重炮蓄力 1.8s 无法完整吃满一次红外窗口，
 *   必须先蓄力再补探测或选择更快的武器；雷达更粗但窗口更长，二者各有取舍；
 * - 锁定点不预判目标速度：接触只是快照，目标移动后会脱靶——
 *   蓄力锁定是“把弹幕打向看见的位置”，不是“保证命中”。
 */

import type { DetectorContact, DetectorFrame, DetectorKind } from './detector';

/** 蓄力锁定规则标定（按探测器种类） */
export interface ChargeLockRule {
  /** HUD / 调试读数用的短名 */
  readonly label: string;
  /** 可用于火控的接触最大年龄（秒）：超过后视为过时，不再参与锁定 */
  readonly maxContactAge: number;
  /**
   * 是否只接受 iff='enemy' 的接触：
   * - 雷达 true（有 IFF，只锁敌军，绝不锁友军 / 中立星）；
   * - 红外 false（无 IFF，只能锁 unknown 车辆接触，团队模式存在误锁友军的风险）。
   */
  readonly requireEnemy: boolean;
}

/**
 * 蓄力锁定规则表（平衡标定）：
 * - 红外：maxContactAge 0.5s = contactHold，只吃“当前扫到 / 刚扫到”的精确接触；
 * - 雷达：maxContactAge 1.0s = 一个脉冲周期，2.0s 记忆中的旧点不再用于火控。
 */
export const CHARGE_LOCK_RULES: Readonly<Record<DetectorKind, ChargeLockRule>> = Object.freeze({
  infrared: Object.freeze({
    label: '红外锁定',
    maxContactAge: 0.5,
    requireEnemy: false,
  }),
  radar: Object.freeze({
    label: '雷达锁定',
    maxContactAge: 1.0,
    requireEnemy: true,
  }),
});

/** 蓄力锁定结果：GameSim 可直接把 (x, y) 当作蓄力瞄准点 */
export interface ChargeLockResult {
  /** 锁定点世界坐标（格）：红外 = 目标真实坐标；雷达 = 极坐标量化圆点 */
  readonly x: number;
  readonly y: number;
  /** 锁定来源探测器种类 */
  readonly source: DetectorKind;
  /** 接触航迹号（不透明，仅供 HUD / 调试显示） */
  readonly trackId: string;
  /** 目标距探测器中心的距离（格）：红外真实距离；雷达量化距离 */
  readonly distance: number;
  /** 接触年龄（秒，= frame.time − contact.detectedAt） */
  readonly age: number;
  /** 接触位置误差半径（格）：红外 0；雷达约 2.0–3.3 */
  readonly errorRadius: number;
}

/** 某条接触是否符合某规则的锁定条件（不含“是否最近”排序） */
export function isChargeLockContactEligible(
  contact: DetectorContact,
  rule: ChargeLockRule,
  frameTime: number,
): boolean {
  if (contact.targetClass !== 'vehicle') return false;
  if (rule.requireEnemy) {
    if (contact.iff !== 'enemy') return false;
  } else if (contact.iff !== 'unknown' && contact.iff !== 'enemy') {
    // 红外正常情况下只有 unknown；若未来扩展 IFF，也绝不锁友军 / 中立
    return false;
  }
  const age = frameTime - contact.detectedAt;
  if (!Number.isFinite(age) || age < 0) return false;
  return age <= rule.maxContactAge + 1e-9;
}

/**
 * 从探测器帧中选择蓄力锁定目标（纯函数）：
 * - frame 为 null / 无合格接触 → null；
 * - 只在 targetClass='vehicle' 的接触里选；星 / 基地永不参与；
 * - 红外（requireEnemy=false）接受 unknown 车辆接触；雷达（requireEnemy=true）只接受 enemy；
 * - 接触年龄必须 ≤ 对应规则的 maxContactAge（红外 0.5s / 雷达 1.0s）；
 * - 多目标选距离最近的；距离相同时选 detectedAt 更新的；
 *   完全并列时保持接触数组顺序（确定性）。
 */
export function selectChargeLock(frame: DetectorFrame | null): ChargeLockResult | null {
  if (!frame) return null;
  const rule = CHARGE_LOCK_RULES[frame.kind];
  if (!rule) return null;

  let best: DetectorContact | null = null;
  for (const contact of frame.contacts) {
    if (!isChargeLockContactEligible(contact, rule, frame.time)) continue;
    if (best === null) {
      best = contact;
      continue;
    }
    const closer = contact.distance < best.distance - 1e-9;
    const sameDistanceFresh =
      Math.abs(contact.distance - best.distance) <= 1e-9 && contact.detectedAt > best.detectedAt;
    if (closer || sameDistanceFresh) best = contact;
  }
  if (!best) return null;

  return {
    x: best.x,
    y: best.y,
    source: frame.kind,
    trackId: best.trackId,
    distance: best.distance,
    age: Math.max(0, frame.time - best.detectedAt),
    errorRadius: best.errorRadius,
  };
}