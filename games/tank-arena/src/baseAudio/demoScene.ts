/**
 * 基地防御全流程演示时间线（纯数据 + 纯函数，无 DOM 依赖）
 *
 * 供 base-audio.html 试听页实时驱动画面与触发音效，也供 scripts/bake-base-audio.mjs 离线合成演示 WAV。
 * 时间线按 src/base/defense.ts 的真实防御节奏编排：
 * 目标进入 16 格射界（-24° / 12.5 格）→ 炮塔以 55°/s 回转（0.56s 内到位）→ 0.6s 火控锁定 →
 * 开火（0.6s）→ 2.4s 自动装填 → 第二发（3.0s）→ 跳弹（4.8s）→ 标准炮击穿（5.6s）→
 * 重炮击穿（6.5s）→ HP 跌破 25% 触发告急警报（7.4s）→ 基地被毁、对局结束（9.0s）。
 */

import { BASE_SPEC, evaluateWeaponAgainstBase } from '../base/spec';
import { WEAPON_CATALOG } from '../weapons/catalog';

export const BASE_DEMO_DURATION = 13.0;
/** 演示场景起始耐久：1200 / 3000（40%，略高于 25% 告急线 750，便于演示两发击穿后跌破 25%） */
export const BASE_DEMO_START_HP = 1200;
/** 演示场景最大耐久（用于画面血条比例，与基地规格同口径） */
export const BASE_DEMO_MAX_HP = BASE_SPEC.maxHp;

export const BASE_DEMO_TARGET = Object.freeze({
  angleDeg: -24,
  rangeCells: 12.5,
});

/** 演示用实际伤害（复用基地受击结算：标准炮约 156.44 / 重炮 520） */
export const BASE_DEMO_STANDARD_DAMAGE = evaluateWeaponAgainstBase(
  WEAPON_CATALOG['standard-cannon'],
  0,
).damage;
export const BASE_DEMO_HEAVY_DAMAGE = evaluateWeaponAgainstBase(WEAPON_CATALOG['heavy-cannon'], 0).damage;

/** -24° 回转到位耗时：|角度| / 55°/s + 加减速补偿 0.12s（与 renderBaseTraverseSlew 同一公式） */
export const BASE_DEMO_SLEW_SECONDS =
  Math.abs((BASE_DEMO_TARGET.angleDeg * Math.PI) / 180) / ((55 * Math.PI) / 180) + 0.12;

export type BaseDemoEventKind =
  | 'target-enter'
  | 'acquire'
  | 'fire'
  | 'reload'
  | 'hit-deflect'
  | 'hit-standard'
  | 'hit-heavy'
  | 'alarm-on'
  | 'destroyed';

export interface BaseDemoEvent {
  readonly t: number;
  readonly kind: BaseDemoEventKind;
  readonly label: string;
  readonly detail: string;
}

export const BASE_DEMO_EVENTS: readonly BaseDemoEvent[] = Object.freeze([
  { t: 0.0, kind: 'target-enter', label: '目标进入 16 格射界', detail: '敌方坦克出现在 -24° 方位、12.5 格外' },
  { t: 0.0, kind: 'acquire', label: '火控锁定 0.6s', detail: '三段测距脉冲上行 → 锁定双音确认' },
  { t: 0.6, kind: 'fire', label: '固定式标准炮开火', detail: '75mm · 240 伤害 · 弹速 34 格/s' },
  { t: 0.6, kind: 'reload', label: '自动装填 2.4s', detail: '开闩 → 抛壳 → 推弹 → 闭锁' },
  { t: 3.0, kind: 'fire', label: '装填完成 · 第二发', detail: '2.4s 单发装填周期循环' },
  { t: 3.0, kind: 'reload', label: '自动装填 2.4s', detail: '开闩 → 抛壳 → 推弹 → 闭锁' },
  { t: 4.8, kind: 'hit-deflect', label: '基地受击 · 未击穿', detail: '机枪打不穿 DEF 300，跳弹' },
  { t: 5.6, kind: 'hit-standard', label: '基地受击 · 标准炮击穿', detail: `156.44 伤害 / 发（HP -${BASE_DEMO_STANDARD_DAMAGE.toFixed(2)}）` },
  { t: 6.5, kind: 'hit-heavy', label: '基地受击 · 重炮击穿', detail: `520 伤害 / 发（HP -${BASE_DEMO_HEAVY_DAMAGE.toFixed(0)}）` },
  { t: 7.4, kind: 'alarm-on', label: '耐久告急警报', detail: 'HP 跌破 25%（750 / 3000）→ 循环警报' },
  { t: 9.0, kind: 'destroyed', label: '基地被毁 · 对局结束', detail: 'HP 归零 → 该方立即判负' },
]);

export const BASE_DEMO_ALARM_START = 7.4;
export const BASE_DEMO_ALARM_END = 9.0;
export const BASE_DEMO_DESTROYED_AT = 9.0;

export interface BaseDemoState {
  /** 当前阶段标题 */
  label: string;
  /** 当前阶段说明 */
  detail: string;
  /** 基地剩余耐久 */
  hp: number;
  hpRatio: number;
  /** 目标是否在射界内 */
  targetPresent: boolean;
  /** 火控是否已锁定 */
  locked: boolean;
  /** 锁定进度 0–1 */
  lockProgress: number;
  /** 炮塔当前方位（度，0 = 正东，负值 = 逆时针） */
  turretAngleDeg: number;
  /** 距最近一次开火的秒数；未开火或超过 1.2s 为 Infinity */
  firingAge: number;
  /** 最近一次受击类型 */
  impactKind: 'none' | 'deflect' | 'standard' | 'heavy';
  /** 距最近一次受击的秒数；无受击或超过 0.9s 为 Infinity */
  impactAge: number;
  /** 是否处于耐久告急警报 */
  alarm: boolean;
  /** 基地是否已被摧毁 */
  destroyed: boolean;
  /** 距基地被毁的秒数；未毁为 -1 */
  destroyedAge: number;
}

function latestEventAt(time: number): BaseDemoEvent | null {
  let found: BaseDemoEvent | null = null;
  for (const ev of BASE_DEMO_EVENTS) {
    if (ev.t <= time + 1e-9) found = ev;
  }
  return found;
}

/** 按演示时间 t（秒）求当前画面 / 状态（纯函数，无副作用） */
export function getBaseDemoState(t: number): BaseDemoState {
  const time = Math.max(0, Number.isFinite(t) ? t : 0);

  // 耐久：起始 1200，标准炮击穿 -156.44，重炮击穿 -520，9.0s 归零
  let hp = BASE_DEMO_START_HP;
  if (time >= 5.6) hp -= BASE_DEMO_STANDARD_DAMAGE;
  if (time >= 6.5) hp -= BASE_DEMO_HEAVY_DAMAGE;
  if (time >= BASE_DEMO_DESTROYED_AT) hp = 0;
  hp = Math.max(0, hp);

  const targetPresent = time < 8.6;
  const locked = time >= 0.6 && targetPresent;
  const lockProgress = targetPresent ? Math.min(1, time / 0.6) : 0;

  const targetAngle = BASE_DEMO_TARGET.angleDeg;
  const moveProgress = Math.min(1, time / BASE_DEMO_SLEW_SECONDS);
  // 与回转加减速一致的平滑推进：前 0.12s 加速、末 0.12s 减速（time=0 时保持 +0，避免出现 -0）
  const turretAngleDeg = moveProgress > 0 ? targetAngle * moveProgress : 0;

  let firingAge = Number.POSITIVE_INFINITY;
  for (const ev of BASE_DEMO_EVENTS) {
    if (ev.kind === 'fire' && ev.t <= time + 1e-9) {
      const age = time - ev.t;
      if (age <= 1.2) firingAge = Math.min(firingAge, age);
    }
  }

  let impactKind: BaseDemoState['impactKind'] = 'none';
  let impactAge = Number.POSITIVE_INFINITY;
  for (const ev of BASE_DEMO_EVENTS) {
    if (ev.t > time + 1e-9) continue;
    const age = time - ev.t;
    if (age > 0.9) continue;
    if (ev.kind === 'hit-deflect' && age < impactAge) {
      impactKind = 'deflect';
      impactAge = age;
    } else if (ev.kind === 'hit-standard' && age < impactAge) {
      impactKind = 'standard';
      impactAge = age;
    } else if (ev.kind === 'hit-heavy' && age < impactAge) {
      impactKind = 'heavy';
      impactAge = age;
    }
  }

  const alarm = time >= BASE_DEMO_ALARM_START && time < BASE_DEMO_ALARM_END;
  const destroyed = time >= BASE_DEMO_DESTROYED_AT;
  const destroyedAge = destroyed ? time - BASE_DEMO_DESTROYED_AT : -1;

  const latest = latestEventAt(time);
  let label = '核心待机低鸣';
  let detail = '基地核心反应堆 55Hz 慢呼吸 · 等待目标进入 16 格射界';
  if (latest) {
    label = latest.label;
    detail = latest.detail;
  }

  return {
    label,
    detail,
    hp,
    hpRatio: hp / BASE_DEMO_MAX_HP,
    targetPresent,
    locked,
    lockProgress,
    turretAngleDeg,
    firingAge,
    impactKind,
    impactAge,
    alarm,
    destroyed,
    destroyedAge,
  };
}
