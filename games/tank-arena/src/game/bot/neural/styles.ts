/**
 * 神经网络 AI · 风格定义
 *
 * 每种风格都有独立的一套网络权重与历史战绩（localStorage 持久化），
 * 但共用同一套「神经网络输出 → 作战程序」的动作空间：
 * 网络每一小段时间根据战场态势选择一个 BotTacticId 执行，
 * 战斗结束用胜利 / 失败作为 +1 / -1 的奖惩信号更新策略。
 *
 * 风格差异来自两部分：
 * 1. 初始战术与固定的风格先验（tacticPrior），让不同 AI 一开始就有明显性格；
 * 2. 独立网络权重长期学习，逐渐针对玩家的习惯演化出自己的打法。
 */

import type { BotTacticId } from '../tactics';

export type NeuralStyleId = 'aggressive' | 'sniper' | 'guerrilla' | 'fortress' | 'opportunist';

export interface NeuralStyleDef {
  readonly id: NeuralStyleId;
  readonly name: string;
  readonly en: string;
  readonly description: string;
  /** 第一场战斗的初始作战程序 */
  readonly initialTactic: BotTacticId;
  /** 风格先验：叠加在网络输出 logits 上，让不同风格天生偏好不同打法（允许被训练慢慢覆盖） */
  readonly tacticPrior: Partial<Record<BotTacticId, number>>;
}

export const NEURAL_STYLES: readonly NeuralStyleDef[] = Object.freeze([
  Object.freeze({
    id: 'aggressive' as const,
    name: '侵略者',
    en: 'AGGRESSOR',
    description: '压迫式 neural AI：偏好猎杀、全军突击与贴脸，学习如何把战斗拖进近距火力圈。',
    initialTactic: 'hunter' as const,
    tacticPrior: Object.freeze({
      hunter: 1.6,
      'all-in': 1.35,
      'rush-base': 1.1,
      brawler: 1.25,
      'focus-weak': 0.9,
      balanced: 0.3,
    }),
  }),
  Object.freeze({
    id: 'sniper' as const,
    name: '狙击手',
    en: 'SNIPER',
    description: '远程 neural AI：偏好蓄力齐射、拉扯风筝与集火，学习保持射程优势并用齐射惩罚冒进。',
    initialTactic: 'charge-volley' as const,
    tacticPrior: Object.freeze({
      'charge-volley': 1.8,
      kite: 1.45,
      'focus-weak': 1.0,
      balanced: 0.25,
      flank: 0.35,
    }),
  }),
  Object.freeze({
    id: 'guerrilla' as const,
    name: '游击者',
    en: 'GUERRILLA',
    description: '机动 neural AI：偏好绕侧、游击消耗与拉扯，学习如何避开正面火力并持续换位。',
    initialTactic: 'flank' as const,
    tacticPrior: Object.freeze({
      flank: 1.65,
      skirmish: 1.4,
      kite: 1.2,
      'star-chaser': 0.65,
      hunter: 0.5,
    }),
  }),
  Object.freeze({
    id: 'fortress' as const,
    name: '堡垒',
    en: 'FORTRESS',
    description: '稳健 neural AI：偏好均衡推进、猎杀与游击，学习用更保守的节奏换血并守住优势。',
    initialTactic: 'balanced' as const,
    tacticPrior: Object.freeze({
      balanced: 1.5,
      hunter: 1.15,
      skirmish: 1.0,
      kite: 0.75,
      'focus-weak': 0.55,
    }),
  }),
  Object.freeze({
    id: 'opportunist' as const,
    name: '机会主义者',
    en: 'OPPORTUNIST',
    description: '抓机会的 neural AI：偏好集火残血、抢星与猎杀，学习收割低血量目标和滚雪球。',
    initialTactic: 'focus-weak' as const,
    tacticPrior: Object.freeze({
      'focus-weak': 1.75,
      'star-chaser': 1.35,
      hunter: 1.05,
      flank: 0.75,
      balanced: 0.3,
    }),
  }),
]);

export function neuralStyleById(id: NeuralStyleId): NeuralStyleDef {
  const style = NEURAL_STYLES.find((entry) => entry.id === id);
  if (!style) throw new Error(`未知神经网络 AI 风格：${id}`);
  return style;
}

export function isNeuralStyleId(value: string): value is NeuralStyleId {
  return NEURAL_STYLES.some((entry) => entry.id === value);
}