import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  createDefaultPlayerControls,
  loadPlayerControls,
  normalizePlayerControls,
  PLAYER_CONTROLS_STORAGE_KEY,
  savePlayerControls,
} from '../src/gameControls/playerControls';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    dump() {
      return Object.fromEntries(data);
    },
  };
}

describe('玩家操作方案（独立存档）', () => {
  it('默认固定 WSAD 移动，炮台为鼠标方案', () => {
    const profile = createDefaultPlayerControls();
    assert.equal(profile.hullMode, 'wasd');
    assert.equal(profile.turretMode, 'mouse');
    assert.equal(profile.bindings.forward, 'KeyW');
    assert.equal(profile.bindings.backward, 'KeyS');
    assert.equal(profile.bindings.turnLeft, 'KeyA');
    assert.equal(profile.bindings.turnRight, 'KeyD');
  });

  it('旧 controlDebug 方向键存档不会污染玩家操作', () => {
    const storage = memoryStorage({
      'tank.controlDebug.settings.v1': JSON.stringify({
        version: 1,
        hullMode: 'wasd',
        turretMode: 'mouse',
        bindings: {
          forward: 'ArrowUp',
          backward: 'ArrowDown',
          turnLeft: 'ArrowLeft',
          turnRight: 'ArrowRight',
        },
        mouseFireButton: 0,
      }),
    });
    const profile = loadPlayerControls(storage);
    assert.equal(profile.bindings.forward, 'KeyW');
    assert.equal(profile.bindings.turnRight, 'KeyD');
  });

  it('新存档被写坏时清洗回 WASD，并拒绝方向键移动', () => {
    const storage = memoryStorage({
      [PLAYER_CONTROLS_STORAGE_KEY]: JSON.stringify({
        version: 1,
        hullMode: 'wasd',
        turretMode: 'mouse',
        bindings: {
          forward: 'ArrowUp',
          backward: 'ArrowDown',
          turnLeft: 'ArrowLeft',
          turnRight: 'ArrowRight',
        },
        mouseFireButton: 0,
      }),
    });
    const profile = loadPlayerControls(storage);
    assert.equal(profile.bindings.forward, 'KeyW');
    assert.equal(profile.bindings.backward, 'KeyS');
    assert.equal(profile.bindings.turnLeft, 'KeyA');
    assert.equal(profile.bindings.turnRight, 'KeyD');
  });

  it('保存时会写回清洗后的键位', () => {
    const storage = memoryStorage();
    const dirty = normalizePlayerControls({
      version: 1,
      hullMode: 'wasd',
      turretMode: 'mouse',
      bindings: { forward: 'ArrowUp' },
      mouseFireButton: 0,
    });
    savePlayerControls(dirty, storage);
    const saved = JSON.parse(storage.dump()[PLAYER_CONTROLS_STORAGE_KEY] || '{}');
    assert.equal(saved.bindings.forward, 'KeyW');
  });

  it('灵敏度默认值完整，旧存档加载后自动补齐', () => {
    const defaults = createDefaultPlayerControls().sensitivity;
    assert.deepEqual(defaults, {
      cameraFollow: 1,
      turretTurn: 1,
      joystickMove: 1,
      joystickTurn: 1,
      joystickDeadzone: 0.12,
      zoomSpeed: 1,
    });
    const profile = normalizePlayerControls({ version: 1, bindings: {} });
    assert.deepEqual(profile.sensitivity, defaults);
  });

  it('灵敏度非法值清洗到有效范围', () => {
    const profile = normalizePlayerControls({
      sensitivity: {
        cameraFollow: 99,
        turretTurn: -3,
        joystickMove: 'bad',
        joystickTurn: 1.25,
        joystickDeadzone: 2,
        zoomSpeed: Number.NaN,
      },
    });
    assert.deepEqual(profile.sensitivity, {
      cameraFollow: 2,
      turretTurn: 0.3,
      joystickMove: 1,
      joystickTurn: 1.25,
      joystickDeadzone: 0.3,
      zoomSpeed: 1,
    });
  });
});