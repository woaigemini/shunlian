/**
 * 神经网络 AI · 小型多层感知机（MLP）+ REINFORCE 策略梯度
 *
 * 纯 TypeScript、零 DOM / 零第三方依赖，浏览器与 Node 测试共用。
 *
 * - 结构：输入 → 若干 ReLU 隐层 → 输出 logits（softmax 策略）
 * - 学习：一场战斗结束后，用「胜利 +1 / 失败 -1 / 平局 0」作为回报，
 *   对整场战斗里每个战术决策执行 REINFORCE：
 *   Δlogits ∝ (onehot(action) − softmax(logits)) × advantage
 * - 优势 = reward − 移动平均 baseline，降低稀疏胜负奖励的方差；
 * - 所有随机数走种子化 PRNG，方便测试与复现。
 */

export interface NeuralNetworkSnapshot {
  inputSize: number;
  hiddenSizes: number[];
  outputSize: number;
  /** weights[layer][output][input] */
  weights: number[][][];
  /** biases[layer][output] */
  biases: number[][];
}

export interface NeuralForwardResult {
  logits: number[];
  probabilities: number[];
  /** activations[0] = input，activations[layer+1] = 该层激活输出 */
  activations: number[][];
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softmax(logits: readonly number[]): number[] {
  let max = Number.NEGATIVE_INFINITY;
  for (const value of logits) if (value > max) max = value;
  const exps = logits.map((value) => Math.exp(value - max));
  const sum = exps.reduce((acc, value) => acc + value, 0) || 1;
  return exps.map((value) => value / sum);
}

function relu(value: number): number {
  return value > 0 ? value : 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isValidSnapshot(value: unknown): value is NeuralNetworkSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as Partial<NeuralNetworkSnapshot>;
  if (!Number.isInteger(snapshot.inputSize) || !Number.isInteger(snapshot.outputSize)) return false;
  if (!Array.isArray(snapshot.hiddenSizes) || !snapshot.hiddenSizes.every((size) => Number.isInteger(size))) return false;
  if (!Array.isArray(snapshot.weights) || !Array.isArray(snapshot.biases)) return false;
  const layers = snapshot.hiddenSizes.length + 1;
  if (snapshot.weights.length !== layers || snapshot.biases.length !== layers) return false;
  const sizes = [snapshot.inputSize!, ...snapshot.hiddenSizes, snapshot.outputSize!];
  for (let layer = 0; layer < layers; layer += 1) {
    const rows = snapshot.weights[layer];
    const biases = snapshot.biases[layer];
    if (!Array.isArray(rows) || !Array.isArray(biases) || rows.length !== biases.length) return false;
    if (rows.length !== sizes[layer + 1]) return false;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== sizes[layer]) return false;
    }
  }
  return true;
}

export class NeuralNetwork {
  readonly inputSize: number;
  readonly hiddenSizes: number[];
  readonly outputSize: number;
  readonly weights: number[][][];
  readonly biases: number[][];

  constructor(
    config: { inputSize: number; hiddenSizes: readonly number[]; outputSize: number; seed?: number },
    snapshot?: NeuralNetworkSnapshot,
  ) {
    if (snapshot) {
      if (!isValidSnapshot(snapshot)) throw new Error('神经网络快照格式不合法');
      this.inputSize = snapshot.inputSize;
      this.hiddenSizes = [...snapshot.hiddenSizes];
      this.outputSize = snapshot.outputSize;
      this.weights = snapshot.weights.map((layer) => layer.map((row) => [...row]));
      this.biases = snapshot.biases.map((layer) => [...layer]);
      return;
    }
    this.inputSize = config.inputSize;
    this.hiddenSizes = [...config.hiddenSizes];
    this.outputSize = config.outputSize;
    const random = mulberry32(config.seed ?? 0x51a7c0de);
    const sizes = [this.inputSize, ...this.hiddenSizes, this.outputSize];
    this.weights = [];
    this.biases = [];
    for (let layer = 0; layer < sizes.length - 1; layer += 1) {
      const inSize = sizes[layer]!;
      const outSize = sizes[layer + 1]!;
      const scale = Math.sqrt(6 / (inSize + outSize));
      const rows: number[][] = [];
      const biases: number[] = [];
      for (let out = 0; out < outSize; out += 1) {
        const row: number[] = [];
        for (let input = 0; input < inSize; input += 1) row.push((random() * 2 - 1) * scale);
        rows.push(row);
        biases.push((random() * 2 - 1) * scale * 0.1);
      }
      this.weights.push(rows);
      this.biases.push(biases);
    }
  }

  static fromSnapshot(snapshot: NeuralNetworkSnapshot): NeuralNetwork {
    return new NeuralNetwork(
      { inputSize: snapshot.inputSize, hiddenSizes: snapshot.hiddenSizes, outputSize: snapshot.outputSize },
      snapshot,
    );
  }

  forward(input: readonly number[]): NeuralForwardResult {
    if (input.length !== this.inputSize) {
      throw new Error(`神经网络输入维度不匹配：${input.length} !== ${this.inputSize}`);
    }
    const activations: number[][] = [input.slice()];
    let current = input.slice();
    let lastLogits: number[] = [];
    for (let layer = 0; layer < this.weights.length; layer += 1) {
      const rows = this.weights[layer]!;
      const biases = this.biases[layer]!;
      const z = rows.map((row, index) => {
        let sum = biases[index]!;
        for (let i = 0; i < row.length; i += 1) sum += row[i]! * current[i]!;
        return sum;
      });
      if (layer === this.weights.length - 1) {
        lastLogits = z.slice();
        const probabilities = softmax(z);
        activations.push(probabilities);
        current = probabilities;
      } else {
        const next = z.map(relu);
        activations.push(next);
        current = next;
      }
    }
    return { logits: lastLogits, probabilities: softmax(lastLogits), activations };
  }

  /**
   * 单条策略梯度更新。
   * @param features 决策时的输入特征
   * @param action 选中的动作下标
   * @param advantage 回报 − baseline
   * @param learningRate 学习率
   * @param logitBias 可选固定 logits 偏置（风格先验）；采样与梯度必须使用同一条策略分布
   */
  train(
    features: readonly number[],
    action: number,
    advantage: number,
    learningRate = 0.025,
    logitBias?: readonly number[],
  ): void {
    if (action < 0 || action >= this.outputSize) return;
    const forward = this.forward(features);
    const policyLogits = forward.logits.map((logit, index) => logit + (logitBias?.[index] ?? 0));
    const policyProbabilities = softmax(policyLogits);
    const clippedAdvantage = clamp(advantage, -2, 2);
    let delta = policyProbabilities.map(
      (probability, index) => (probability - (index === action ? 1 : 0)) * clippedAdvantage,
    );

    for (let layer = this.weights.length - 1; layer >= 0; layer -= 1) {
      const prevActivation = forward.activations[layer]!;
      const rows = this.weights[layer]!;
      const biases = this.biases[layer]!;
      for (let out = 0; out < rows.length; out += 1) {
        const gradient = delta[out] ?? 0;
        if (gradient === 0) continue;
        const row = rows[out]!;
        for (let input = 0; input < row.length; input += 1) {
          row[input] = row[input]! - learningRate * gradient * (prevActivation[input] ?? 0);
        }
        biases[out] = biases[out]! - learningRate * gradient;
      }
      if (layer > 0) {
        const previousActivation = forward.activations[layer]!;
        const nextDelta = new Array(this.weights[layer - 1]!.length).fill(0) as number[];
        for (let out = 0; out < rows.length; out += 1) {
          const gradient = delta[out] ?? 0;
          for (let input = 0; input < rows[out]!.length; input += 1) {
            nextDelta[input] = nextDelta[input]! + rows[out]![input]! * gradient;
          }
        }
        for (let index = 0; index < nextDelta.length; index += 1) {
          if (previousActivation[index]! <= 0) nextDelta[index] = 0;
        }
        delta = nextDelta;
      }
    }
  }

  snapshot(): NeuralNetworkSnapshot {
    return {
      inputSize: this.inputSize,
      hiddenSizes: [...this.hiddenSizes],
      outputSize: this.outputSize,
      weights: this.weights.map((layer) => layer.map((row) => [...row])),
      biases: this.biases.map((layer) => [...layer]),
    };
  }
}