/**
 * 战斗战术脚本（机器人 AI 行为配置）
 *
 * 每个玩家（每个车库）绑定一种战术；对战中双方使用同一套战术执行代码，只是参数不同，
 * 从而把“战术差异”与“数值差异”分开测试。
 */

export type TacticId =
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

export interface TacticDef {
  id: TacticId;
  name: string;
  description: string;
  /** 目标选择优先级：最近 / 当前血量最低 */
  targetPriority: 'nearest' | 'lowest-hp';
  /** 是否团队集火（同方玩家共享一个集火目标） */
  focusFire: boolean;
  /** 基地目标优先级：先打坦克 / 基地优先 */
  basePriority: 'after-tanks' | 'first';
  /** 移动策略 */
  movement: 'advance' | 'rush-base' | 'defend' | 'flank' | 'hold-mid';
  /** 交战时绕圈走位（躲避无提前量炮弹） */
  orbit: boolean;
  /** 理想交战距离 = 主武器有效射程 × 该系数 */
  engageRangeFactor: number;
  /** 守家半径（格，仅 defend 使用） */
  defendRadius?: number;
  /** 是否使用炮台蓄力齐射（需模拟层 charge 开关；冷却期照常普通射击） */
  charge?: boolean;
  /** 星阶开启时是否所有玩家都主动抢星（默认仅每队 1 号玩家抢） */
  starFocus?: boolean;
}

export const TACTICS: readonly TacticDef[] = [
  {
    id: 'balanced',
    name: '均衡推进',
    description: '沿最短路径推进；遇敌先打坦克、无敌再打基地；保持主武器 75% 有效射程绕圈。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.75,
  },
  {
    id: 'rush-base',
    name: '直冲基地',
    description: '无视路上坦克，只要基地进入视线与射程就优先轰基地，贴脸绕圈躲炮塔。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'first',
    movement: 'rush-base',
    orbit: true,
    engageRangeFactor: 0.75,
  },
  {
    id: 'hunter',
    name: '猎杀坦克',
    description: '团队集火最近的可见敌方坦克，清完有生力量后才转火基地。',
    targetPriority: 'nearest',
    focusFire: true,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.75,
  },
  {
    id: 'focus-weak',
    name: '集火残血',
    description: '团队优先集火当前血量最低的敌方坦克，快速造成减员形成多打少。',
    targetPriority: 'lowest-hp',
    focusFire: true,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.75,
  },
  {
    id: 'defend',
    name: '守家防守',
    description: '不主动出击，停在己方基地炮塔射界内；敌人进入射程才接战，借基地炮塔打反手。',
    targetPriority: 'nearest',
    focusFire: true,
    basePriority: 'after-tanks',
    movement: 'defend',
    orbit: true,
    engageRangeFactor: 0.8,
    defendRadius: 10,
  },
  {
    id: 'flank',
    name: '绕侧游击',
    description: '先绕到敌方基地侧翼再压进，保持 90% 有效射程远距离输出，不正面冲门。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'flank',
    orbit: true,
    engageRangeFactor: 0.9,
  },
  {
    id: 'brawler',
    name: '近战贴脸',
    description: '压到 45% 有效射程内绕圈贴脸，最大化近距火力与散布优势。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.45,
  },
  {
    id: 'charge-volley',
    name: '蓄力齐射',
    description: '保持 80% 有效射程，平台蓄满后四类武器同帧齐射；蓄力冷却期用普通射击过渡（需模拟层 charge 开关）。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.8,
    charge: true,
  },
  {
    id: 'kite',
    name: '拉扯风筝',
    description: '始终保持在主武器 100% 有效射程上沿，敌人逼近就后撤，利用射程差消耗对手。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 1.0,
  },
  {
    id: 'skirmish',
    name: '游击消耗',
    description: '控中场打游击：保持 70% 有效射程绕圈，优先补刀残血目标，不主动冲基地。',
    targetPriority: 'lowest-hp',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'hold-mid',
    orbit: true,
    engageRangeFactor: 0.7,
  },
  {
    id: 'all-in',
    name: '全军突击',
    description: '不绕圈、直线压上，45% 有效射程内集火最近目标；基地模式为基地优先的强攻策略。',
    targetPriority: 'nearest',
    focusFire: true,
    basePriority: 'first',
    movement: 'rush-base',
    orbit: false,
    engageRangeFactor: 0.45,
  },
  {
    id: 'star-chaser',
    name: '抢星战术',
    description: '星阶开启时全队主动抢己方近角星，拿星后回中接战；无星时按均衡推进。',
    targetPriority: 'nearest',
    focusFire: false,
    basePriority: 'after-tanks',
    movement: 'advance',
    orbit: true,
    engageRangeFactor: 0.75,
    starFocus: true,
  },
];

export function tacticById(id: TacticId): TacticDef {
  const found = TACTICS.find((t) => t.id === id);
  if (!found) throw new Error(`未知战术：${id}`);
  return found;
}
