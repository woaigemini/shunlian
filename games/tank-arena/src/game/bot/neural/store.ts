/**
 * 神经网络 AI · 本地持久化（浏览器 localStorage / 测试内存）
 *
 * 存的是「每个风格一套网络权重 + 训练统计」，不存战斗录像：
 * - 刷新页面、重新进入游戏后继续沿用上一次的权重；
 * - 每场挑战结束（胜利或失败）由 NeuralBotController 调用 save；
 * - Node 单元测试没有 localStorage 时自动回退到进程内内存存储。
 */

import type { NeuralNetworkSnapshot } from './network';
import type { NeuralStyleId } from './styles';

export interface NeuralStyleProgress {
  episodes: number;
  wins: number;
  losses: number;
  /** REINFORCE 移动平均 baseline */
  baseline: number;
  /** 最近一场的奖励：+1 胜利 / -1 失败 / 0 平局 */
  lastReward: number;
  /** 最近一次训练时间（毫秒时间戳） */
  lastPlayedAt: number;
}

export interface NeuralStyleState {
  snapshot: NeuralNetworkSnapshot;
  progress: NeuralStyleProgress;
}

export interface NeuralStore {
  load(styleId: NeuralStyleId): NeuralStyleState | null;
  save(styleId: NeuralStyleId, state: NeuralStyleState): void;
}

export function emptyNeuralProgress(): NeuralStyleProgress {
  return {
    episodes: 0,
    wins: 0,
    losses: 0,
    baseline: 0,
    lastReward: 0,
    lastPlayedAt: 0,
  };
}

const MEMORY_KEY_PREFIX = 'tank-arena.neural.v1.';

function cloneState(state: NeuralStyleState): NeuralStyleState {
  return {
    snapshot: {
      inputSize: state.snapshot.inputSize,
      hiddenSizes: [...state.snapshot.hiddenSizes],
      outputSize: state.snapshot.outputSize,
      weights: state.snapshot.weights.map((layer) => layer.map((row) => [...row])),
      biases: state.snapshot.biases.map((layer) => [...layer]),
    },
    progress: { ...state.progress },
  };
}

/** 进程内内存存储：测试、隐私模式或 localStorage 不可用时使用 */
export function createMemoryNeuralStore(): NeuralStore {
  const local = new Map<string, NeuralStyleState>();
  return {
    load(styleId) {
      const state = local.get(MEMORY_KEY_PREFIX + styleId);
      return state ? cloneState(state) : null;
    },
    save(styleId, state) {
      local.set(MEMORY_KEY_PREFIX + styleId, cloneState(state));
    },
  };
}

const defaultMemoryStore = createMemoryNeuralStore();

/** 浏览器 localStorage 存储；任何异常都静默回退，不影响战斗 */
export function createBrowserNeuralStore(): NeuralStore {
  if (typeof window === 'undefined') return defaultMemoryStore;
  let available = false;
  try {
    const probe = '__tank_neural_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    available = true;
  } catch {
    available = false;
  }
  if (!available) return createMemoryNeuralStore();
  return {
    load(styleId) {
      try {
        const raw = window.localStorage.getItem(MEMORY_KEY_PREFIX + styleId);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<NeuralStyleState>;
        if (!parsed || typeof parsed !== 'object') return null;
        if (!parsed.snapshot || !parsed.progress || typeof parsed.progress !== 'object') return null;
        return parsed as NeuralStyleState;
      } catch {
        return null;
      }
    },
    save(styleId, state) {
      try {
        window.localStorage.setItem(MEMORY_KEY_PREFIX + styleId, JSON.stringify(state));
      } catch {
        // 隐私模式 / 配额已满：本场照常战斗，只丢失持久化
      }
    },
  };
}

let defaultStore: NeuralStore | null = null;

/** 默认存储：浏览器用 localStorage，Node 测试用内存 */
export function defaultNeuralStore(): NeuralStore {
  if (!defaultStore) defaultStore = createBrowserNeuralStore();
  return defaultStore;
}

export function getNeuralStyleProgress(
  styleId: NeuralStyleId,
  store: NeuralStore = defaultNeuralStore(),
): NeuralStyleProgress {
  return store.load(styleId)?.progress ?? emptyNeuralProgress();
}

export function neuralWinRate(progress: NeuralStyleProgress): number {
  const total = progress.episodes;
  return total > 0 ? progress.wins / total : 0;
}

/** 仅用于测试隔离：重置默认存储（内存版每个实例本就隔离） */
export function resetDefaultNeuralStoreForTests(): void {
  defaultStore = null;
}