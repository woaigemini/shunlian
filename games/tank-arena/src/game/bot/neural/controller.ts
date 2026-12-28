/**
 * 神经网络 AI · 自我学习控制器
 *
 * 与经典 BotController 共用同一套底层驾驶 / 寻路 / 瞄具 / 开火逻辑，
 * 区别在于：每隔一小段时间，网络会根据当前战场特征输出一个「作战程序」，
 * 并在战斗结束时用胜利 / 失败作为奖惩，更新输出策略。
 *
 * 这样既保留经典 AI 的稳定驾驶，又让神经网络负责真正的「战术选择」，
 * 不同风格（侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者）有独立网络与风格先验，
 * 每次挑战都会把结果写回 localStorage，形成持续成长。
 */

import {
  BotController,
  type BotDecision,
  type BotSelfSnapshot,
  type BotUnitSnapshot,
  type BotWorldSnapshot,
} from '../controller';
import {
  BOT_TACTICS,
  type BotDifficultyId,
  type BotTacticId,
} from '../tactics';
import { NeuralNetwork } from './network';
import { NEURAL_STYLES, neuralStyleById, type NeuralStyleDef, type NeuralStyleId } from './styles';
import {
  defaultNeuralStore,
  emptyNeuralProgress,
  type NeuralStore,
  type NeuralStyleProgress,
  type NeuralStyleState,
} from './store';

export interface NeuralBotControllerOptions {
  readonly style: NeuralStyleId;
  readonly difficulty: BotDifficultyId;
  readonly teamIndex: number;
  readonly side: 'player' | 'enemy';
  readonly seed?: number;
  readonly store?: NeuralStore;
}

interface PolicyDecision {
  readonly features: number[];
  readonly action: number;
  readonly logProbability: number;
}

const FEATURE_COUNT = 20;
const POLICY_INTERVAL = 2.2;
/** 神经网络的动作空间：不使用「守家防守」，避免学习出完全静止的 AI */
const NEURAL_ACTION_TACTICS = BOT_TACTICS.filter((tactic) => tactic.id !== 'defend');

function hashText(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function softmax(logits: readonly number[]): number[] {
  let max = Number.NEGATIVE_INFINITY;
  for (const value of logits) if (value > max) max = value;
  const exps = logits.map((value) => Math.exp(value - max));
  const sum = exps.reduce((acc, value) => acc + value, 0) || 1;
  return exps.map((value) => value / sum);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class NeuralBotController extends BotController {
  readonly style: NeuralStyleDef;
  readonly side: 'player' | 'enemy';

  private readonly store: NeuralStore;
  private readonly network: NeuralNetwork;
  private progress: NeuralStyleProgress;
  private decisions: PolicyDecision[] = [];
  private policyTimer = 0;
  private rngState: number;
  private lastSelectedTactic: string | null = null;

  constructor(options: NeuralBotControllerOptions) {
    const style = neuralStyleById(options.style);
    super({
      tactic: style.initialTactic,
      difficulty: options.difficulty,
      teamIndex: options.teamIndex,
      seed: options.seed,
    });
    this.style = style;
    this.side = options.side;
    this.store = options.store ?? defaultNeuralStore();
    this.rngState = (options.seed ?? hashText(style.id)) * 1664525 + 1013904223;
    let saved: NeuralStyleState | null = null;
    try {
      saved = this.store.load(style.id);
    } catch {
      saved = null;
    }
    this.progress = saved?.progress ?? emptyNeuralProgress();
    if (saved && saved.snapshot.outputSize === NEURAL_ACTION_TACTICS.length) {
      try {
        this.network = NeuralNetwork.fromSnapshot(saved.snapshot);
      } catch {
        this.network = new NeuralNetwork({
          inputSize: FEATURE_COUNT,
          hiddenSizes: [36, 24],
          outputSize: NEURAL_ACTION_TACTICS.length,
          seed: hashText(style.id),
        });
      }
    } else {
      this.network = new NeuralNetwork({
        inputSize: FEATURE_COUNT,
        hiddenSizes: [36, 24],
        outputSize: NEURAL_ACTION_TACTICS.length,
        seed: hashText(style.id),
      });
    }
    this.lastSelectedTactic = this.tactic.id;
  }

  /** 单位死亡 / 单场重生：只重置驾驶与寻路，不丢掉本场已积累的学习样本 */
  override reset(): void {
    super.reset();
    this.policyTimer = 0;
  }

  /** 整局重开 / 换图：开始一个新回合，清空旧决策样本 */
  resetEpisode(): void {
    super.reset();
    this.policyTimer = 0;
    this.decisions = [];
    this.lastSelectedTactic = this.tactic.id;
  }

  override update(dt: number, world: BotWorldSnapshot): BotDecision {
    this.policyTimer -= dt;
    if (this.policyTimer <= 0) {
      this.policyTimer = POLICY_INTERVAL;
      const features = this.observe(world);
      const probabilities = this.actionProbabilities(features);
      const action = this.sampleAction(probabilities);
      const tactic = NEURAL_ACTION_TACTICS[action];
      if (tactic) {
        this.decisions.push({
          features,
          action,
          logProbability: Math.log(Math.max(probabilities[action] ?? 0, 1e-6)),
        });
        this.lastSelectedTactic = tactic.id;
        if (this.tactic.id !== tactic.id) this.setTactic(tactic.id);
      }
    }
    return super.update(dt, world);
  }

  /**
   * 一场挑战结束：胜 +1 / 负 -1 / 平 0。
   * 对局中所有战术选择做一次 REINFORCE 更新，并持久化网络与统计。
   */
  finishEpisode(winner: 'player' | 'enemy' | null): NeuralStyleProgress {
    const reward = winner === null ? 0 : winner === this.side ? 1 : -1;
    if (this.decisions.length > 0) {
      const advantage = clamp(reward - this.progress.baseline, -2, 2);
      const styleBias = this.styleBias();
      for (const decision of this.decisions) {
        this.network.train(decision.features, decision.action, advantage, 0.035, styleBias);
      }
    }
    this.progress = {
      episodes: this.progress.episodes + 1,
      wins: this.progress.wins + (reward > 0 ? 1 : 0),
      losses: this.progress.losses + (reward < 0 ? 1 : 0),
      baseline: this.progress.baseline * 0.8 + reward * 0.2,
      lastReward: reward,
      lastPlayedAt: Date.now(),
    };
    this.store.save(this.style.id, {
      snapshot: this.network.snapshot(),
      progress: this.progress,
    });
    this.decisions = [];
    this.policyTimer = 0;
    return { ...this.progress };
  }

  /** 当前风格的训练进度（供 UI 显示） */
  get progressSnapshot(): NeuralStyleProgress {
    return { ...this.progress };
  }

  private styleBias(): number[] {
    return NEURAL_ACTION_TACTICS.map((tactic) => this.style.tacticPrior[tactic.id as BotTacticId] ?? 0);
  }

  private actionProbabilities(features: number[]): number[] {
    const forward = this.network.forward(features);
    const bias = this.styleBias();
    return softmax(forward.logits.map((logit, index) => logit + (bias[index] ?? 0)));
  }

  private sampleAction(probabilities: readonly number[]): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    const roll = this.rngState / 4294967296;
    let accumulator = 0;
    for (let index = 0; index < probabilities.length; index += 1) {
      accumulator += probabilities[index] ?? 0;
      if (roll <= accumulator) return index;
    }
    return Math.max(0, probabilities.length - 1);
  }

  /** 20 维战场特征：自身运动 / 血量、最近敌人、双方基地、最近星、时间和人数 */
  private observe(world: BotWorldSnapshot): number[] {
    const self = world.self;
    const map = world.map;
    const nearestEnemy = this.nearestEnemy(world);
    const nearestStar = this.nearestStarPoint(world);
    const ownBase = world.ownBaseCenter;
    const enemyBase = world.enemyBaseCenter;
    const distance = nearestEnemy
      ? Math.hypot(nearestEnemy.x - self.x, nearestEnemy.y - self.y)
      : 0;
    const aliveEnemies = world.units.filter((unit) => unit.alive && unit.side !== self.side).length;
    const aliveAllies = world.units.filter((unit) => unit.alive && unit.side === self.side).length;
    return [
      self.x / map.width,
      self.y / map.height,
      Math.sin(self.hullAngle),
      Math.cos(self.hullAngle),
      clamp(self.hullV / 5, -1, 1),
      self.maxHp > 0 ? clamp(self.hp / self.maxHp, 0, 1) : 0,
      nearestEnemy ? (nearestEnemy.x - self.x) / 50 : 0,
      nearestEnemy ? (nearestEnemy.y - self.y) / 50 : 0,
      nearestEnemy ? clamp(distance / 40, 0, 1) : 0,
      nearestEnemy ? clamp(nearestEnemy.hp / Math.max(1, nearestEnemy.maxHp), 0, 1) : 0,
      nearestEnemy ? 1 : 0,
      ownBase ? (ownBase.x - self.x) / 50 : 0,
      ownBase ? (ownBase.y - self.y) / 50 : 0,
      enemyBase ? (enemyBase.x - self.x) / 50 : 0,
      enemyBase ? (enemyBase.y - self.y) / 50 : 0,
      nearestStar ? (nearestStar.x - self.x) / 50 : 0,
      nearestStar ? (nearestStar.y - self.y) / 50 : 0,
      clamp(world.simTime / 1200, 0, 1),
      clamp(aliveEnemies / 3, 0, 1),
      clamp(aliveAllies / 3, 0, 1),
    ];
  }

  private nearestEnemy(world: BotWorldSnapshot): BotUnitSnapshot | null {
    let best: BotUnitSnapshot | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const unit of world.units) {
      if (!unit.alive || unit.side === this.side) continue;
      const distance = Math.hypot(unit.x - world.self.x, unit.y - world.self.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = unit;
      }
    }
    return best;
  }

  private nearestStarPoint(world: BotWorldSnapshot): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const pickup of world.stars.activePickups) {
      const distance = Math.hypot(pickup.x - world.self.x, pickup.y - world.self.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { x: pickup.x, y: pickup.y };
      }
    }
    return best;
  }
}

/** 供菜单读取：某风格当前是否已经有网络、训练了多少场 */
export function neuralStyleSummary(styleId: NeuralStyleId, store?: NeuralStore): {
  style: NeuralStyleDef;
  progress: NeuralStyleProgress;
  trained: boolean;
} {
  const target = neuralStyleById(styleId);
  const progress = store
    ? store.load(styleId)?.progress ?? emptyNeuralProgress()
    : defaultNeuralStore().load(styleId)?.progress ?? emptyNeuralProgress();
  return { style: target, progress, trained: progress.episodes > 0 };
}

export { NEURAL_STYLES };