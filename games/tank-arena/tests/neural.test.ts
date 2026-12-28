/**
 * 神经网络 AI 测试：
 * - MLP 前向 / 策略梯度更新方向正确；
 * - 网络快照可序列化 / 恢复；
 * - 神经网络控制器按风格创建，胜负奖励会累计训练进度并持久化；
 * - 3v3 混合风格会生成多个不同风格的神经网络敌人。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { NeuralNetwork } from '../src/game/bot/neural/network';
import { NeuralBotController } from '../src/game/bot/neural/controller';
import { NEURAL_STYLES } from '../src/game/bot/neural/styles';
import { createMemoryNeuralStore, emptyNeuralProgress } from '../src/game/bot/neural/store';
import { GameSim } from '../src/game/sim';
import { buildMapByBiome } from '../src/maps';
import { createDefaultUnitBlueprint } from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import type { MapState } from '../src/mapModel';
import type { ShellState } from '../src/game/sim';

const DT = 1 / 60;
const IDLE = { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 } as const;

function makeArena(): MapState {
  return {
    format: 'continuous',
    version: 3,
    id: 'neural-arena',
    name: 'neural arena',
    biome: 'plains',
    width: 64,
    height: 40,
    baseVisionRadius: 24,
    terrains: [],
    walls: [],
    landmarks: [],
    player: { x: 12, y: 20 },
    enemy: { x: 52, y: 20 },
  } as MapState;
}

function idleInput() {
  return {
    dt: DT,
    chassisIntent: IDLE,
    mouseAim: null,
    fireHeld: false,
    enemyFire: true,
    detectorHeld: false,
  };
}

describe('神经网络 AI · MLP 学习', () => {
  it('前向输出概率和为 1，奖励为正时提高被选择动作的概率', () => {
    const network = new NeuralNetwork({
      inputSize: 4,
      hiddenSizes: [8, 6],
      outputSize: 3,
      seed: 7,
    });
    const features = [0.1, -0.2, 0.3, 0.4];
    const before = network.forward(features).probabilities;
    assert.ok(Math.abs(before.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
    network.train(features, 1, 1, 0.1);
    const after = network.forward(features).probabilities;
    assert.ok(after[1]! > before[1]!, '正奖励应提高被选择的动作概率');
  });

  it('负奖励时降低被选择动作的概率', () => {
    const network = new NeuralNetwork({ inputSize: 3, hiddenSizes: [6], outputSize: 3, seed: 11 });
    const features = [0.2, 0.1, -0.1];
    const before = network.forward(features).probabilities;
    network.train(features, 2, -1, 0.1);
    const after = network.forward(features).probabilities;
    assert.ok(after[2]! < before[2]!, '负奖励应降低被选择的动作概率');
  });

  it('网络快照恢复后输出完全一致', () => {
    const network = new NeuralNetwork({ inputSize: 5, hiddenSizes: [10, 8], outputSize: 4, seed: 3 });
    const input = [0.3, -0.5, 0.2, 0.8, -0.1];
    const before = network.forward(input).probabilities;
    const restored = NeuralNetwork.fromSnapshot(network.snapshot());
    const after = restored.forward(input).probabilities;
    for (let index = 0; index < before.length; index += 1) {
      assert.ok(Math.abs(before[index]! - after[index]!) < 1e-12);
    }
  });
});

describe('神经网络 AI · 风格与自学习', () => {
  it('5 种风格均已定义，初始战术各不相同且具备风格先验', () => {
    assert.equal(NEURAL_STYLES.length, 5);
    const initial = new Set(NEURAL_STYLES.map((style) => style.initialTactic));
    assert.ok(initial.size >= 4);
    for (const style of NEURAL_STYLES) {
      assert.ok(style.name.length > 0);
      assert.ok(Object.keys(style.tacticPrior).length > 0);
    }
  });

  it('神经网络敌人会按风格创建，胜负奖励更新训练进度并写入 store', () => {
    const store = createMemoryNeuralStore();
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: {
        enemies: 1,
        difficulty: 'normal',
        neuralStyle: 'aggressive',
        neuralStore: store,
        tacticSeed: 1,
      },
    });
    const bot = sim.enemyUnit.bot;
    assert.ok(bot instanceof NeuralBotController);
    assert.equal(bot.style.id, 'aggressive');
    assert.equal(bot.progressSnapshot.episodes, 0);
    for (let i = 0; i < 60 * 6; i += 1) {
      sim.step(idleInput());
      sim.drainEvents();
    }
    bot.finishEpisode('enemy');
    const saved = store.load('aggressive');
    assert.ok(saved);
    assert.equal(saved.progress.episodes, 1);
    assert.equal(saved.progress.wins, 1);
    assert.equal(saved.progress.lastReward, 1);
    assert.ok(saved.snapshot.weights.length > 0);
    // 再次进入同一风格的战斗应沿用上次进度
    const next = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: {
        enemies: 1,
        difficulty: 'normal',
        neuralStyle: 'aggressive',
        neuralStore: store,
        tacticSeed: 2,
      },
    });
    const nextBot = next.enemyUnit.bot;
    assert.ok(nextBot instanceof NeuralBotController);
    assert.equal(nextBot.progressSnapshot.episodes, 1);
    assert.equal(nextBot.progressSnapshot.wins, 1);
  });

  it('真实基地被击毁时自动结算：敌方神经 AI 收到失败奖励并保存', () => {
    const store = createMemoryNeuralStore();
    const sim = new GameSim({
      map: buildMapByBiome('plains'),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: { enemies: 1, difficulty: 'normal', neuralStyle: 'sniper', neuralStore: store },
    });
    const enemyBase = sim.baseBattle.bases.enemy;
    const center = sim.baseBattle.placements.enemy.center;
    enemyBase.hp = 1;
    const weapon = WEAPON_CATALOG['standard-cannon'];
    const shell: ShellState = {
      ownerKey: 'player',
      ownerSide: 'player',
      slotIndex: 0,
      weaponId: 'standard-cannon',
      weapon,
      x: center.x - 1,
      y: center.y,
      vx: 40,
      vy: 0,
      traveled: 0,
      maxDistance: 100,
    };
    sim.shells.push(shell);
    for (let i = 0; i < 10; i += 1) {
      sim.step(idleInput());
      sim.drainEvents();
    }
    const saved = store.load('sniper');
    assert.ok(saved);
    assert.equal(saved.progress.episodes, 1);
    assert.equal(saved.progress.losses, 1);
    assert.equal(saved.progress.lastReward, -1);
  });

  it('3v3 混合神经网络风格会生成多个不同风格的敌人', () => {
    const store = createMemoryNeuralStore();
    const sim = new GameSim({
      map: makeArena(),
      playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
      enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
      team: {
        enemies: 3,
        allies: 2,
        difficulty: 'normal',
        neuralStyle: 'mixed',
        neuralStore: store,
        tacticSeed: 1,
      },
    });
    const styles = sim.units
      .filter((unit) => unit.side === 'enemy')
      .map((unit) => (unit.bot instanceof NeuralBotController ? unit.bot.style.id : null));
    assert.equal(styles.length, 3);
    assert.ok(styles.every((style) => style !== null));
    assert.equal(new Set(styles).size, 3);
  });

  it('空 store 的初始进度为 0，不会误报已有训练', () => {
    const store = createMemoryNeuralStore();
    assert.deepEqual(store.load('sniper')?.progress ?? emptyNeuralProgress(), emptyNeuralProgress());
  });
});