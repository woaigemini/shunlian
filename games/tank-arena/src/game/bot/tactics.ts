/**
 * 人机对战 · 作战程序（机器人战术脚本）
 *
 * 这些战术脚本最初由平衡性测试工作区（balance-lab/src/tactics.ts）产出，
 * 用于 1v1 / 2v2 / 3v3 平衡性实测；现在移植为游戏本体的正式 AI 行为配置。
 *
 * 设计口径：
 * - 每个 AI 单位绑定一种战术；同一场战斗里所有 AI 共用同一套执行代码（BotController），
 *   只是战术参数不同，从而把「战术差异」与「数值差异」严格分开；
 * - 战术只描述「想怎么打」，不复制任何武器 / 底盘数值；射程、伤害、装填等全部实时读取游戏模块；
 * - 新增战术只允许扩展本文件的 BOT_TACTICS 表，不允许在控制器里写死具体战术的 if/else。
 */

export type BotTacticId =
  | 'balanced'
  | 'rush-base'
  | 'hunter'
  | 'focus-weak'
  | 'defend'
  | 'flank'
  | 'brawler'
  | 'charge-volley'
  | 'kite'
  | 'skirmish'
  | 'all-in'
  | 'star-chaser';

/** 目标选择优先级：最近 / 当前血量最低 */
export type BotTargetPriority = 'nearest' | 'lowest-hp';
/** 移动策略：推进 / 直冲基地 / 守家 / 绕侧 / 控中场 */
export type BotMovement = 'advance' | 'rush-base' | 'defend' | 'flank' | 'hold-mid';

export interface BotTacticDef {
  /** 内置程序为固定 ID；本地导入程序必须使用 custom- 前缀 */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** 目标选择优先级：最近 / 当前血量最低 */
  readonly targetPriority: BotTargetPriority;
  /** 是否团队集火（同方 AI 共享一个集火目标） */
  readonly focusFire: boolean;
  /** 基地目标优先级：先打坦克 / 基地优先 */
  readonly basePriority: 'after-tanks' | 'first';
  /** 移动策略 */
  readonly movement: BotMovement;
  /** 交战时绕圈走位（躲避无提前量炮弹） */
  readonly orbit: boolean;
  /** 理想交战距离 = 主武器有效射程 × 该系数 */
  readonly engageRangeFactor: number;
  /** 守家半径（格，仅 defend 使用） */
  readonly defendRadius?: number;
  /** 是否使用炮台蓄力齐射（冷却期照常普通射击） */
  readonly charge?: boolean;
  /** 星阶开启时是否所有玩家都主动抢星（默认仅每队 1 号玩家抢） */
  readonly starFocus?: boolean;
}

/** 全部作战程序（顺序即菜单展示顺序；新增程序追加到末尾，保持既有 ID 稳定） */
export const BOT_TACTICS: readonly BotTacticDef[] = Object.freeze([
  Object.freeze({
    id: 'balanced',
    name: '均衡推进',
    description: '沿最短路径推进；遇敌先打坦克、无敌再打基地；保持主武器 75% 有效射程绕圈。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.75,
  }),
  Object.freeze({
    id: 'rush-base',
    name: '直冲基地',
    description: '无视路上坦克，只要基地进入视线与射程就优先轰基地，贴脸绕圈躲炮塔。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'first' as const,
    movement: 'rush-base' as const,
    orbit: true,
    engageRangeFactor: 0.75,
  }),
  Object.freeze({
    id: 'hunter',
    name: '猎杀坦克',
    description: '团队集火最近的可见敌方坦克，清完有生力量后才转火基地。',
    targetPriority: 'nearest' as const,
    focusFire: true,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.75,
  }),
  Object.freeze({
    id: 'focus-weak',
    name: '集火残血',
    description: '团队优先集火当前血量最低的敌方坦克，快速造成减员形成多打少。',
    targetPriority: 'lowest-hp' as const,
    focusFire: true,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.75,
  }),
  Object.freeze({
    id: 'defend',
    name: '守家防守',
    description: '不主动出击，停在己方基地炮塔射界内；敌人进入射程才接战，借基地炮塔打反手。',
    targetPriority: 'nearest' as const,
    focusFire: true,
    basePriority: 'after-tanks' as const,
    movement: 'defend' as const,
    orbit: true,
    engageRangeFactor: 0.8,
    defendRadius: 10,
  }),
  Object.freeze({
    id: 'flank',
    name: '绕侧游击',
    description: '先绕到敌方基地侧翼再压进，保持 90% 有效射程远距离输出，不正面冲门。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'flank' as const,
    orbit: true,
    engageRangeFactor: 0.9,
  }),
  Object.freeze({
    id: 'brawler',
    name: '近战贴脸',
    description: '压到 45% 有效射程内绕圈贴脸，最大化近距火力与散布优势。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.45,
  }),
  Object.freeze({
    id: 'charge-volley',
    name: '蓄力齐射',
    description: '保持 80% 有效射程，平台蓄满后四类武器同帧齐射；蓄力冷却期用普通射击过渡。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.8,
    charge: true,
  }),
  Object.freeze({
    id: 'kite',
    name: '拉扯风筝',
    description: '始终保持在主武器 100% 有效射程上沿，敌人逼近就后撤，利用射程差消耗对手。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 1.0,
  }),
  Object.freeze({
    id: 'skirmish',
    name: '游击消耗',
    description: '控中场打游击：保持 70% 有效射程绕圈，优先补刀残血目标，不主动冲基地。',
    targetPriority: 'lowest-hp' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'hold-mid' as const,
    orbit: true,
    engageRangeFactor: 0.7,
  }),
  Object.freeze({
    id: 'all-in',
    name: '全军突击',
    description: '不绕圈、直线压上，45% 有效射程内集火最近目标；基地模式为基地优先的强攻策略。',
    targetPriority: 'nearest' as const,
    focusFire: true,
    basePriority: 'first' as const,
    movement: 'rush-base' as const,
    orbit: false,
    engageRangeFactor: 0.45,
  }),
  Object.freeze({
    id: 'star-chaser',
    name: '抢星战术',
    description: '星阶开启时全队主动抢己方近角星，拿星后回中接战；无星时按均衡推进。',
    targetPriority: 'nearest' as const,
    focusFire: false,
    basePriority: 'after-tanks' as const,
    movement: 'advance' as const,
    orbit: true,
    engageRangeFactor: 0.75,
    starFocus: true,
  }),
]);

/**
 * 运行期注册的自定义作战程序（来自本地 TA-TACTIC/1 文件）。
 * 与内置程序隔离保存，内置表始终保持只读。
 */
const CUSTOM_TACTICS = new Map<string, BotTacticDef>();

/**
 * 注册一个已通过协议校验的自定义作战程序。
 * 同 ID 重复注册会覆盖旧定义；与内置程序 ID 冲突时拒绝。
 */
export function registerBotTactic(definition: BotTacticDef): void {
  if (!definition.id) throw new Error('作战程序 ID 不能为空');
  if (BOT_TACTICS.some((tactic) => tactic.id === definition.id)) {
    throw new Error(`作战程序 ID 与内置程序冲突：${definition.id}`);
  }
  CUSTOM_TACTICS.set(definition.id, Object.freeze({ ...definition }));
}

/** 注销自定义作战程序（测试 / 热更新场景使用） */
export function unregisterBotTactic(id: string): void {
  CUSTOM_TACTICS.delete(id);
}

/** 查找作战程序：先查内置目录，再查运行期注册的自定义程序 */
export function findBotTactic(id: string): BotTacticDef | null {
  return BOT_TACTICS.find((tactic) => tactic.id === id) ?? CUSTOM_TACTICS.get(id) ?? null;
}

/** 是否为当前已注册的作战程序（内置或自定义） */
export function isKnownBotTactic(id: string): boolean {
  return findBotTactic(id) !== null;
}

export function botTacticById(id: string): BotTacticDef {
  const found = findBotTactic(id);
  if (!found) throw new Error(`未知作战程序：${id}`);
  return found;
}

/* ───────────────────────── AI 操作水平（难度） ───────────────────────── */

export type BotDifficultyId = 'easy' | 'normal' | 'hard' | 'nightmare';

export interface BotDifficultyDef {
  readonly id: BotDifficultyId;
  readonly name: string;
  readonly en: string;
  readonly desc: string;
  /** 开火角度容差（弧度）：越大越容易在炮口还没对准时开火 */
  readonly aimToleranceRad: number;
  /** 瞄准抖动幅度（弧度）：实际瞄准点围绕理想点周期性偏移，越大越容易打偏 */
  readonly aimErrorRad: number;
  /** 有效射程使用率：1 = 到最大射程才交火，0.75 = 进入 75% 射程才交火 */
  readonly fireRangeFactor: number;
  /** 目标刷新间隔（秒）：越大反应越慢 */
  readonly reactionTime: number;
  /** 是否计算一阶提前量（人类玩家会打提前量） */
  readonly leadTargets: boolean;
}

export const BOT_DIFFICULTIES: readonly BotDifficultyDef[] = Object.freeze([
  Object.freeze({
    id: 'easy' as const,
    name: '简单',
    en: 'RECRUIT',
    desc: 'AI 瞄准慢、还击少，适合熟悉操作。',
    aimToleranceRad: 0.2,
    aimErrorRad: 0.14,
    fireRangeFactor: 0.72,
    reactionTime: 0.85,
    leadTargets: false,
  }),
  Object.freeze({
    id: 'normal' as const,
    name: '普通',
    en: 'REGULAR',
    desc: 'AI 正常瞄准与走位，会主动还击。',
    aimToleranceRad: 0.1,
    aimErrorRad: 0.06,
    fireRangeFactor: 0.9,
    reactionTime: 0.4,
    leadTargets: true,
  }),
  Object.freeze({
    id: 'hard' as const,
    name: '困难',
    en: 'VETERAN',
    desc: 'AI 反应更快，会绕侧与集火基地。',
    aimToleranceRad: 0.07,
    aimErrorRad: 0.04,
    fireRangeFactor: 0.95,
    reactionTime: 0.25,
    leadTargets: true,
  }),
  Object.freeze({
    id: 'nightmare' as const,
    name: '噩梦',
    en: 'NIGHTMARE',
    desc: 'AI 几乎不失误，持续压制与预判走位。',
    aimToleranceRad: 0.03,
    aimErrorRad: 0.003,
    fireRangeFactor: 1.0,
    reactionTime: 0.06,
    leadTargets: true,
  }),
]);

export function botDifficultyById(id: BotDifficultyId): BotDifficultyDef {
  const found = BOT_DIFFICULTIES.find((difficulty) => difficulty.id === id);
  if (!found) throw new Error(`未知 AI 难度：${id}`);
  return found;
}

/** 按难度给出默认作战程序（玩家未手动指定战术时使用） */
export function defaultTacticForDifficulty(id: BotDifficultyId): BotTacticId {
  switch (id) {
    case 'easy':
      return 'balanced';
    case 'normal':
      return 'balanced';
    case 'hard':
      return 'hunter';
    case 'nightmare':
      return 'focus-weak';
    default:
      return 'balanced';
  }
}

/**
 * 为一场团队战斗分配作战程序：
 * - 玩家队伍：队友默认使用「均衡推进 / 猎杀坦克」等配合玩家；
 * - 敌方队伍：按给定序列轮转，保证同一队内尽量不重复，体现“不同作战程序”。
 * 返回顺序与传入单位一一对应（不含玩家本人）。
 */
/** 不同难度下的敌方自动作战程序池：低难度偏保守，高难度偏进攻 / 机制利用 */
const ENEMY_TACTIC_POOLS: Readonly<Record<BotDifficultyId, readonly BotTacticId[]>> = Object.freeze({
  easy: Object.freeze(['balanced', 'skirmish', 'kite'] as const),
  normal: Object.freeze(['balanced', 'hunter', 'flank', 'skirmish', 'kite', 'charge-volley'] as const),
  hard: Object.freeze(['hunter', 'focus-weak', 'flank', 'charge-volley', 'brawler', 'star-chaser', 'kite'] as const),
  nightmare: Object.freeze(['focus-weak', 'charge-volley', 'kite', 'all-in', 'star-chaser', 'hunter', 'flank'] as const),
});

/**
 * 为一场团队战斗分配作战程序：
 * - 玩家队伍：队友默认使用「均衡推进 / 猎杀坦克 / 守家 / 绕侧」等配合玩家；
 * - 敌方队伍：按难度选择对应战术池，并轮转保证同队尽量不重复。
 * 返回顺序与传入单位一一对应（不含玩家本人）。
 */
export function assignTeamTactics(
  side: 'player' | 'enemy',
  count: number,
  seed = 0,
  difficulty: BotDifficultyId = 'normal',
): BotTacticId[] {
  const playerFriendly: readonly BotTacticId[] = ['balanced', 'hunter', 'flank', 'skirmish', 'star-chaser', 'charge-volley'];
  const pool = side === 'player' ? playerFriendly : ENEMY_TACTIC_POOLS[difficulty];
  const start = Math.abs(Math.trunc(seed)) % pool.length;
  const out: BotTacticId[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(pool[(start + i) % pool.length]!);
  }
  return out;
}